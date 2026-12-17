import { router } from 'expo-router';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { useRidersMe } from '@/core/api/generated/rider/rider';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { usePreferences } from '@/core/preferences/preferences-store';
import { signOut } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { formatPaise } from '@/lib/format';
import { APPEARANCE_LABEL, AppearanceSheet, Badge, Icon, Logo, radius, Row, Screen, SettingsGroup, SettingsRow, spacing, Text, useColorMode, useTheme, type IconName } from '@/ui';
import { AccountPrivacy } from '@/features/shell/AccountPrivacy';

function openLink(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert('Cannot open this link', 'Check your internet connection or try a different browser.'));
}

export function ProfileScreen() {
  const t = useTheme();
  const config = useAppConfig();
  const me = useRidersMe();
  const r = me.data;
  const appearance = usePreferences((p) => p.appearance);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const dark = useColorMode() === 'dark';

  const logout = () => {
    if (r?.isOnline || r?.currentOrderId) return Alert.alert('Go offline first', 'Switch off duty before signing out.');
    void signOut();
  };

  const initial = r?.fullName?.trim()[0]?.toUpperCase() ?? 'R';

  const vehicle = r ? [r.vehicleType[0].toUpperCase() + r.vehicleType.slice(1), r.vehicleNumber].filter(Boolean).join(' · ') : '';

  return (
    <Screen scroll tone="surface">
      {r ? (
        <View style={[styles.profile, { backgroundColor: dark ? t.surfaceRaised : PROFILE_BG, borderColor: dark ? t.border : 'transparent' }]}>
          <Row gap={spacing.lg} style={{ padding: spacing.lg }}>
            <View style={[styles.avatar, { borderColor: t.sun }]}>
              <Text variant="title" color="#8A5A00" style={{ fontSize: 28 }}>{initial}</Text>
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text variant="title" color="#FFFFFF" numberOfLines={1}>{r.fullName ?? 'Delivery partner'}</Text>
              <Badge label={r.kycStatus === 'approved' ? 'Verified partner' : r.kycStatus} tone={r.kycStatus === 'approved' ? 'success' : 'warning'} icon={r.kycStatus === 'approved' ? 'shield-checkmark' : 'hourglass'} solid />
            </View>
          </Row>
          <View style={[styles.strip, { borderTopColor: 'rgba(255,255,255,0.12)' }]}>
            <Metric icon="star" label="Rating" value={r.ratingAvg.toFixed(1)} />
            <View style={styles.stripRule} />
            <Metric icon="checkmark-circle" label="Acceptance" value={`${Math.round(r.acceptanceRate * 100)}%`} />
            <View style={styles.stripRule} />
            <Metric icon="cash" label="Cash in hand" value={formatPaise(r.cashInHandPaise)} />
          </View>
        </View>
      ) : null}

      {r ? (
        <SettingsGroup title="Your details">
          <SettingsRow icon={r.vehicleType === 'bicycle' ? 'bicycle-outline' : r.vehicleType === 'ev' ? 'flash-outline' : 'speedometer-outline'} title="Vehicle" value={vehicle} />
        </SettingsGroup>
      ) : null}

      <SettingsGroup title="Preferences">
        <SettingsRow icon="color-palette-outline" title="Appearance" value={APPEARANCE_LABEL[appearance]} onPress={() => setAppearanceOpen(true)} />
      </SettingsGroup>

      <AccountPrivacy blocked={r?.isOnline || r?.currentOrderId ? 'Finish your delivery and go offline before deleting your account.' : undefined} />

      <SettingsGroup title="Help & legal">
        <SettingsRow icon="chatbubble-ellipses-outline" title="Rider support" subtitle="Payouts, documents, trip issues" onPress={() => router.push('/support/new')} />
        <SettingsRow icon="document-text-outline" title="Terms of service" onPress={() => openLink(`${env.webUrl}/terms`)} />
      </SettingsGroup>

      <SettingsGroup title="Account">
        {config.updateAvailable && config.updateUrl ? (
          <SettingsRow icon="cloud-download-outline" title={`Update to v${config.latestVersion}`} subtitle={config.releaseNotes ?? 'Tap to download the latest version'} onPress={() => openLink(config.updateUrl!)} />
        ) : null}
        <SettingsRow icon="log-out-outline" title="Sign out" chevron={false} onPress={logout} />
      </SettingsGroup>

      <View style={{ alignItems: 'center', gap: spacing.xs, marginTop: spacing.sm, marginBottom: spacing.xl, opacity: 0.8 }}>
        <Logo size={28} />
        <Text variant="caption" subtle>Bocardo Rider v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </View>

      <AppearanceSheet visible={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </Screen>
  );
}

const PROFILE_BG = '#16222B';

/** One stat in the profile card's bottom strip (white on the dark card). */
function Metric({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={styles.metric}>
      <Row gap={4}>
        <Icon name={icon} size={14} color={t.sun} />
        <Text variant="subheading" color="#FFFFFF" numberOfLines={1} style={{ fontWeight: '800' }}>{value}</Text>
      </Row>
      <Text variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { borderRadius: radius.xl - 6, borderWidth: StyleSheet.hairlineWidth, marginTop: spacing.sm, overflow: 'hidden' },
  avatar: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF4D6', borderWidth: 2.5 },
  strip: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.md },
  stripRule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.12)' },
  metric: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: spacing.xs },
});
