import { useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getUsersMeQueryKey, useUsersMe, usersDeleteAccount, usersUpdate } from '@/core/api/generated/users/users';
import { useActiveAppIcon } from '@/core/app-icon/use-app-icon';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { signOut } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { usePreferences } from '@/core/preferences/preferences-store';
import { PrivacySettingsRow, track } from '@/core/telemetry';
import { APPEARANCE_LABEL, AppearanceSheet, Button, Icon, Input, Logo, radius, Row, Screen, SettingsGroup, SettingsRow, spacing, Text, Toggle, useColorMode, useTheme, VegMark, type IconName } from '@/ui';

function openLink(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert("Couldn't open this link", 'Please try again later.'));
}

export function AccountScreen() {
  const t = useTheme();
  const me = useUsersMe();
  const config = useAppConfig();
  const qc = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const { appearance, vegMode, setVegMode } = usePreferences();
  const { activeIcon, availableIcons } = useActiveAppIcon();
  const dark = useColorMode() === 'dark';

  const saveName = async () => {
    if (!name?.trim()) return;
    try {
      await usersUpdate({ fullName: name.trim() });
      await qc.invalidateQueries({ queryKey: getUsersMeQueryKey() });
      setName(null);
    } catch (e) {
      Alert.alert('Could not save', errorMessage(e));
    }
  };

  const deleteAccount = () =>
    Alert.alert('Delete account?', 'This deletes your sign-in across all Bocardo apps and removes your saved details. Any outlet you own alone will close. Order and payment records may be retained. Finish any active orders or deliveries first.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await usersDeleteAccount();
            await signOut();
          } catch (e) {
            Alert.alert('Could not delete', errorMessage(e));
          }
        },
      },
    ]);

  const displayName = me.data?.fullName || 'Hungry human';
  const initial = displayName.trim()[0]?.toUpperCase() ?? 'B';
  const contact = [me.data?.phone ? `+${me.data.phone}` : null, me.data?.email].filter(Boolean).join(' · ');
  const iconName = availableIcons.find((i) => i.id === activeIcon)?.name.replace(/^Bocardo /, '') ?? 'Classic';
  const supportPhone = config.data?.supportPhone;

  return (
    <Screen scroll tone="surface">
      {/* profile: always a dark card, like a membership card; outlined in dark mode so it still has an edge */}
      <View style={[styles.profile, { backgroundColor: dark ? t.surfaceRaised : PROFILE_BG, borderColor: dark ? t.border : 'transparent' }]}>
        <Row gap={spacing.lg}>
          <View style={[styles.avatar, { borderColor: t.sun }]}>
            <Text variant="title" color="#8A5A00" style={{ fontSize: 28 }}>{initial}</Text>
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            {name === null ? (
              <>
                <Text variant="title" color="#FFFFFF" numberOfLines={1}>{displayName}</Text>
                {contact ? <Text color="rgba(255,255,255,0.72)" numberOfLines={1}>{contact}</Text> : null}
                <Pressable onPress={() => setName(me.data?.fullName ?? '')} accessibilityRole="button" accessibilityLabel="Edit profile" hitSlop={8}>
                  <Row gap={2}>
                    <Text variant="label" color="#FFFFFF">Edit profile</Text>
                    <Icon name="caret-forward" size={12} color="#FFFFFF" />
                  </Row>
                </Pressable>
              </>
            ) : (
              <Input value={name} onChangeText={setName} placeholder="Your name" autoFocus onSubmitEditing={saveName} returnKeyType="done" />
            )}
          </View>
        </Row>
      </View>
      {name !== null ? (
        <Row>
          <Button title="Cancel" kind="ghost" onPress={() => setName(null)} style={{ flex: 1 }} />
          <Button title="Save name" onPress={saveName} style={{ flex: 1 }} />
        </Row>
      ) : null}

      <Row gap={spacing.md}>
        <Tile icon="receipt-outline" label="Your orders" hint="Track & reorder" onPress={() => router.navigate('/orders')} />
        <Tile icon="location-outline" label="Addresses" hint="Home, work & more" onPress={() => router.push('/addresses')} />
      </Row>

      <SettingsGroup title="Your preferences">
        <SettingsRow leading={<VegMark veg />} title="Veg Mode" subtitle="Hide non-veg dishes across the app" right={<Toggle value={vegMode} onValueChange={(v) => { setVegMode(v); track('veg_mode_toggled', { enabled: v }); }} tone="veg" accessibilityLabel="Veg mode" />} />
        <SettingsRow icon="color-palette-outline" title="Appearance" value={APPEARANCE_LABEL[appearance]} onPress={() => setAppearanceOpen(true)} />
        <SettingsRow icon="apps-outline" title="App icon" value={iconName} onPress={() => router.push('/settings/icon')} />
      </SettingsGroup>

      <SettingsGroup title="Privacy & data">
        <PrivacySettingsRow />
      </SettingsGroup>

      <SettingsGroup title="Help & legal">
        <SettingsRow icon="chatbubble-ellipses-outline" title="Help & support" subtitle={supportPhone ? `Raise a ticket or call ${supportPhone}` : 'Send a support request'} onPress={() => router.push('/support/new')} />
        <SettingsRow icon="shield-checkmark-outline" title="Privacy policy" onPress={() => openLink(`${env.webUrl}/privacy`)} />
        <SettingsRow icon="document-text-outline" title="Terms of service" onPress={() => openLink(`${env.webUrl}/terms`)} />
      </SettingsGroup>

      <SettingsGroup title="Account">
        {config.updateAvailable && config.updateUrl ? (
          <SettingsRow icon="cloud-download-outline" title={`Update to v${config.latestVersion}`} subtitle={config.releaseNotes ?? 'Tap to download the latest version'} onPress={() => void openLink(config.updateUrl!)} />
        ) : null}
        <SettingsRow icon="log-out-outline" title="Sign out" chevron={false} onPress={() => { qc.clear(); void signOut(); }} />
        <SettingsRow icon="trash-outline" title="Delete account" destructive chevron={false} onPress={deleteAccount} />
      </SettingsGroup>

      <View style={{ alignItems: 'center', gap: spacing.xs, marginTop: spacing.sm, opacity: 0.8 }}>
        <Logo size={28} />
        <Text variant="caption" subtle>Bocardo v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </View>

      <AppearanceSheet visible={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </Screen>
  );
}

const PROFILE_BG = '#16222B';

function Tile({ icon, label, hint, onPress }: { icon: IconName; label: string; hint: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.tile, { backgroundColor: t.surfaceRaised, opacity: pressed ? 0.7 : 1 }]}>
      <View style={[styles.tileIcon, { backgroundColor: t.surface }]}>
        <Icon name={icon} size={18} color={t.text} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="subheading" numberOfLines={1}>{label}</Text>
        <Text variant="caption" muted numberOfLines={1}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  profile: { borderRadius: radius.xl - 6, padding: spacing.lg, borderWidth: StyleSheet.hairlineWidth, marginTop: spacing.sm },
  avatar: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF4D6', borderWidth: 2.5 },
  tile: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.lg, padding: spacing.md, minHeight: 68 },
  tileIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
