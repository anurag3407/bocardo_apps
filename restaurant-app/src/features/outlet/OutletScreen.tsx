import { useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { errorMessage } from '@/core/api/api-error';
import { partnerSetBusy, partnerSetHours, partnerUpdate } from '@/core/api/generated/partner/partner';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { signOut } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { usePreferences } from '@/core/preferences/preferences-store';
import { APPEARANCE_LABEL, AppearanceSheet, Badge, Button, Card, Chip, EmptyState, ErrorState, Icon, IconBadge, IconButton, Input, Loading, Logo, radius, RatingBadge, Row, Screen, SettingsGroup, SettingsRow, spacing, Text, useColorMode, useTheme } from '@/ui';
import { useBusyUntil, useCurrentRestaurant } from './selected-restaurant';
import { AccountPrivacy } from '@/features/shell/AccountPrivacy';

import { buildSchedule, DAYS, weekFromSlots, type Shift } from './hours';

function openLink(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert('Cannot open this link', 'Check your internet connection or try a different browser.'));
}

export function OutletScreen() {
  const t = useTheme();
  const config = useAppConfig();
  const { current, restaurants, select, refetch, error, isLoading } = useCurrentRestaurant();
  const busyUntil = useBusyUntil(current?.busyUntil);
  const [prep, setPrep] = useState<string | null>(null);
  const [hours, setHours] = useState<{ rid: string; week: Shift[][] } | null>(null);
  const updating = useRef(false);
  const [saving, setSaving] = useState(false);
  const appearance = usePreferences((p) => p.appearance);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const dark = useColorMode() === 'dark';

  if (isLoading) return <Loading label="Opening your outlet…" />;
  if (error) return <Screen><ErrorState error={error} onRetry={() => void refetch()} /></Screen>;
  if (!current) return <Screen><EmptyState icon="storefront-outline" title="No outlet found" action={{ label: 'Check again', onPress: () => void refetch() }} /></Screen>;
  const rid = current.id;
  const isManager = current.memberRole !== 'staff';
  const editedHours = hours?.rid === rid ? hours.week : weekFromSlots(current.hours);
  const changeDay = (day: number, next: Shift[]) =>
    setHours({ rid, week: editedHours.map((value, i) => i === day ? next : value) });

  const run = async (fn: () => Promise<unknown>) => {
    if (updating.current) return;
    updating.current = true;
    setSaving(true);
    try {
      await fn();
      await refetch();
    } catch (e) {
      Alert.alert('Could not update', errorMessage(e));
    } finally {
      updating.current = false;
      setSaving(false);
    }
  };

  const saveHours = () => {
    try {
      const slots = buildSchedule(editedHours);
      const save = () => run(() => partnerSetHours(rid, { hours: slots }).then(() => setHours(null)));
      if (slots.length) return save();
      Alert.alert('Close for the whole week?', 'No orders will be accepted until you set new hours.', [
        { text: 'Keep editing', style: 'cancel' }, { text: 'Close all days', style: 'destructive', onPress: save },
      ]);
    } catch (e) {
      Alert.alert('Check your opening hours', errorMessage(e));
    }
  };

  return (
    <Screen scroll tone="surface">
      <View style={[styles.outlet, { backgroundColor: dark ? t.surfaceRaised : OUTLET_BG, borderColor: dark ? t.border : 'transparent' }]}>
        <Row gap={spacing.lg} style={{ padding: spacing.lg }}>
          <View style={[styles.badge, { borderColor: t.sun }]}>
            <Icon name="storefront" size={28} color="#8A5A00" />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text variant="title" color="#FFFFFF" numberOfLines={2}>{current.name}</Text>
            <Text variant="label" color="rgba(255,255,255,0.7)" style={{ textTransform: 'capitalize' }}>{current.memberRole} access</Text>
          </View>
        </Row>
        <Row gap={spacing.sm} style={[styles.strip, { borderTopColor: 'rgba(255,255,255,0.12)' }]}>
          <Badge label={current.status} tone={current.status === 'active' ? 'success' : 'warning'} icon={current.status === 'active' ? 'checkmark-circle' : 'hourglass'} solid />
          {current.ratingCount > 0 ? <RatingBadge value={current.ratingAvg} count={current.ratingCount} /> : null}
          <View style={{ flex: 1 }} />
          <Text variant="label" color="rgba(255,255,255,0.75)">Commission {current.commissionBps / 100}%</Text>
        </Row>
      </View>

      {restaurants.length > 1 ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="overline" muted>Switch outlet</Text>
          <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
            {restaurants.map((r) => <Chip key={r.id} label={r.name} icon="storefront-outline" active={r.id === rid} onPress={() => { if (!updating.current && r.id !== rid) { setPrep(null); setHours(null); select(r.id); } }} />)}
          </Row>
        </View>
      ) : null}

      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.md}>
          <IconBadge name="pause-circle" size={40} shape="square" background={t.warningSoft} color={t.warningText} />
          <View style={{ flex: 1 }}>
            <Text variant="heading">Busy mode</Text>
            <Text variant="caption" muted>
              {busyUntil ? `Paused until ${new Date(busyUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : 'Pause new orders without going offline'}
            </Text>
          </View>
        </Row>
        <Row>
          {[15, 30, 60].map((m) => <Button key={m} title={`${m} min`} kind="secondary" size="sm" disabled={saving} onPress={() => run(() => partnerSetBusy(rid, { minutes: m }))} style={{ flex: 1 }} />)}
        </Row>
        {busyUntil ? <Button disabled={saving} title="Resume orders now" icon="play" onPress={() => run(() => partnerSetBusy(rid, { minutes: 0 }))} /> : null}
      </Card>

      {isManager ? (
        <>
          <Card style={{ gap: spacing.md }}>
            <Row gap={spacing.md}>
              <IconBadge name="flame" size={40} shape="square" />
              <View style={{ flex: 1 }}>
                <Text variant="heading">Preparation time</Text>
                <Text variant="caption" muted>Default time you need per order</Text>
              </View>
            </Row>
            <Row style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}><Input keyboardType="number-pad" icon="timer-outline" accessibilityLabel="Average preparation time in minutes" value={prep ?? String(current.avgPrepMinutes)} maxLength={3} editable={!saving} onChangeText={(v) => setPrep(v.replace(/[^0-9]/g, ''))} hint="5–120 minutes" /></View>
              <Button title="Save" disabled={saving || prep === null || Number(prep) < 5 || Number(prep) > 120} onPress={() => run(() => partnerUpdate(rid, { avgPrepMinutes: Number(prep) }).then(() => setPrep(null)))} style={{ minHeight: 52 }} />
            </Row>
          </Card>
          <Card style={{ gap: spacing.md }}>
            <Row gap={spacing.md}>
              <IconBadge name="calendar" size={40} shape="square" />
              <View style={{ flex: 1 }}>
                <Text variant="heading">Opening hours</Text>
                <Text variant="caption" muted>24h HH:MM · blank = closed · same time = open all day</Text>
              </View>
            </Row>
            {DAYS.map((day, d) => {
              const daySlots = editedHours[d];
              return (
                <View key={day} style={{ gap: spacing.sm }}>
                  <Row justify="space-between">
                    <Text variant="subheading">{day}</Text>
                    <Button size="sm" kind="ghost" title="Add shift" icon="add" disabled={saving}
                      accessibilityLabel={'Add shift on ' + day}
                      onPress={() => changeDay(d, [...daySlots, { opensAt: '', closesAt: '' }])} />
                  </Row>
                  {daySlots.map((shift, index) => {
                    const change = (patch: Partial<Shift>) =>
                      changeDay(d, daySlots.map((slot, i) => i === index ? { ...slot, ...patch } : slot));
                    const label = day + ' shift ' + (index + 1);
                    return (
                      <Row key={index}>
                        <View style={{ flex: 1 }}>
                          <Input value={shift.opensAt} accessibilityLabel={label + ' opens'} placeholder="10:00" editable={!saving}
                            maxLength={5} onChangeText={(v) => change({ opensAt: v })} />
                        </View>
                        <Text muted>to</Text>
                        <View style={{ flex: 1 }}>
                          <Input value={shift.closesAt} accessibilityLabel={label + ' closes'} placeholder="23:00" editable={!saving}
                            maxLength={5} onChangeText={(v) => change({ closesAt: v })} />
                        </View>
                        {daySlots.length > 1 && !saving ? (
                          <IconButton name="remove-circle-outline" size={34} label={'Remove ' + label} color={t.dangerText}
                            onPress={() => changeDay(d, daySlots.filter((_, i) => i !== index))} />
                        ) : null}
                      </Row>
                    );
                  })}
                </View>
              );
            })}
            <Text variant="caption" subtle>Closing earlier than opening means the slot runs past midnight.</Text>
            <Button title="Save hours" icon="checkmark" disabled={saving || hours?.rid !== rid} onPress={saveHours} />
          </Card>
        </>
      ) : null}

      <SettingsGroup title="Outlet">
        <SettingsRow icon="time-outline" title="Order history" subtitle="Past and cancelled orders" onPress={() => router.push('/history')} />
      </SettingsGroup>

      <SettingsGroup title="Preferences">
        <SettingsRow icon="color-palette-outline" title="Appearance" value={APPEARANCE_LABEL[appearance]} onPress={() => setAppearanceOpen(true)} />
      </SettingsGroup>

      <AccountPrivacy blocked={saving ? 'Wait for your outlet changes to finish.' : undefined} />

      <SettingsGroup title="Help & legal">
        <SettingsRow icon="chatbubble-ellipses-outline" title="Partner support" subtitle="Payouts, menu, documents" onPress={() => router.push('/support/new')} />
        <SettingsRow icon="document-text-outline" title="Terms of service" onPress={() => openLink(`${env.webUrl}/terms`)} />
      </SettingsGroup>

      <SettingsGroup title="Account">
        {config.updateAvailable && config.updateUrl ? (
          <SettingsRow icon="cloud-download-outline" title={`Update to v${config.latestVersion}`} subtitle={config.releaseNotes ?? 'Tap to download the latest version'} onPress={() => openLink(config.updateUrl!)} />
        ) : null}
        <SettingsRow icon="log-out-outline" title="Sign out" chevron={false} onPress={() => void signOut()} />
      </SettingsGroup>

      <View style={{ alignItems: 'center', gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.xl, opacity: 0.8 }}>
        <Logo size={28} />
        <Text variant="caption" subtle>Bocardo Partner v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </View>

      <AppearanceSheet visible={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </Screen>
  );
}

const OUTLET_BG = '#16222B';

const styles = StyleSheet.create({
  outlet: { borderRadius: radius.xl - 6, borderWidth: StyleSheet.hairlineWidth, marginTop: spacing.sm, overflow: 'hidden' },
  badge: { width: 64, height: 64, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF4D6', borderWidth: 2.5 },
  strip: { flexWrap: 'wrap', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
});
