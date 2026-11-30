import { useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { errorMessage } from '@/core/api/api-error';
import { partnerSetBusy, partnerSetHours, partnerUpdate } from '@/core/api/generated/partner/partner';
import { usersDeleteAccount } from '@/core/api/generated/users/users';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { signOut } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { Badge, Button, Card, Chip, Divider, EmptyState, ErrorState, IconBadge, Input, ListItem, Logo, RatingBadge, Row, Screen, spacing, Text, useTheme } from '@/ui';
import { useCurrentRestaurant } from './selected-restaurant';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function OutletScreen() {
  const t = useTheme();
  const config = useAppConfig();
  const { current, restaurants, select, refetch, error } = useCurrentRestaurant();
  const [prep, setPrep] = useState<string | null>(null);
  const [hours, setHours] = useState<Record<number, { opensAt: string; closesAt: string }> | null>(null);

  if (error) return <Screen><ErrorState error={error} onRetry={() => void refetch()} /></Screen>;
  if (!current) return <Screen><EmptyState icon="storefront-outline" title="No outlet found" message="Pull down to retry once the outlet is approved." /></Screen>;
  const rid = current.id;
  const isManager = current.memberRole !== 'staff';
  const editedHours = hours ?? Object.fromEntries(DAYS.map((_, d) => [d, current.hours.find((h) => h.dayOfWeek === d) ?? { opensAt: '', closesAt: '' }]));

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await refetch();
    } catch (e) {
      Alert.alert('Could not update', errorMessage(e));
    }
  };

  const saveHours = () =>
    run(() =>
      partnerSetHours(rid, {
        hours: Object.entries(editedHours)
          .filter(([, h]) => /^\d{2}:\d{2}$/.test(h.opensAt) && /^\d{2}:\d{2}$/.test(h.closesAt))
          .map(([d, h]) => ({ dayOfWeek: Number(d), opensAt: h.opensAt, closesAt: h.closesAt })),
      }).then(() => setHours(null)),
    );

  const deleteAccount = () =>
    Alert.alert(
      'Delete account?',
      'Your personal profile and partner access will be deleted. Order and transaction records are retained for statutory compliance.',
      [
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
      ],
    );

  return (
    <Screen scroll tone="surface" title="Outlet">
      <Card style={{ backgroundColor: t.sky, gap: spacing.md }}>
        <Row gap={spacing.md}>
          <IconBadge name="storefront" size={52} background={t.surfaceRaised} color={t.ink} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" color={t.ink} numberOfLines={2}>{current.name}</Text>
            <Text variant="caption" color={t.ink} style={{ opacity: 0.75, textTransform: 'capitalize' }}>{current.memberRole} access</Text>
          </View>
        </Row>
        <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
          <Badge label={current.status} tone={current.status === 'active' ? 'success' : 'warning'} icon={current.status === 'active' ? 'checkmark-circle' : 'hourglass'} solid />
          {current.ratingCount > 0 ? <RatingBadge value={current.ratingAvg} count={current.ratingCount} /> : null}
          <Badge label={`Commission ${current.commissionBps / 100}%`} tone="neutral" />
        </Row>
      </Card>

      {restaurants.length > 1 ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="overline" muted>Switch outlet</Text>
          <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
            {restaurants.map((r) => <Chip key={r.id} label={r.name} icon="storefront-outline" active={r.id === rid} onPress={() => select(r.id)} />)}
          </Row>
        </View>
      ) : null}

      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.md}>
          <IconBadge name="pause-circle" size={40} shape="square" background={t.warningSoft} color={t.warningText} />
          <View style={{ flex: 1 }}>
            <Text variant="heading">Busy mode</Text>
            <Text variant="caption" muted>
              {current.busyUntil ? `Paused until ${new Date(current.busyUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : 'Pause new orders without going offline'}
            </Text>
          </View>
        </Row>
        <Row>
          {[15, 30, 60].map((m) => <Button key={m} title={`${m} min`} kind="secondary" size="sm" onPress={() => run(() => partnerSetBusy(rid, { minutes: m }))} style={{ flex: 1 }} />)}
        </Row>
        {current.busyUntil ? <Button title="Resume orders now" icon="play" onPress={() => run(() => partnerSetBusy(rid, { minutes: 0 }))} /> : null}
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
              <View style={{ flex: 1 }}><Input keyboardType="number-pad" icon="timer-outline" accessibilityLabel="Average preparation time in minutes" value={prep ?? String(current.avgPrepMinutes)} onChangeText={setPrep} hint="minutes" /></View>
              <Button title="Save" disabled={prep === null} onPress={() => run(() => partnerUpdate(rid, { avgPrepMinutes: Number(prep) }).then(() => setPrep(null)))} style={{ minHeight: 52 }} />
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
            <Row>
              <View style={{ width: 44 }} />
              <Text variant="overline" subtle style={{ flex: 1 }}>Opens</Text>
              <Text variant="overline" subtle style={{ flex: 1 }}>Closes</Text>
            </Row>
            {DAYS.map((day, d) => (
              <Row key={day}>
                <Text variant="subheading" style={{ width: 44 }}>{day}</Text>
                <View style={{ flex: 1 }}><Input value={editedHours[d].opensAt} accessibilityLabel={`${day} opening time`} placeholder="10:00" onChangeText={(v) => setHours({ ...editedHours, [d]: { ...editedHours[d], opensAt: v } })} /></View>
                <View style={{ flex: 1 }}><Input value={editedHours[d].closesAt} accessibilityLabel={`${day} closing time`} placeholder="23:00" onChangeText={(v) => setHours({ ...editedHours, [d]: { ...editedHours[d], closesAt: v } })} /></View>
              </Row>
            ))}
            <Text variant="caption" subtle>Closing earlier than opening means the slot runs past midnight.</Text>
            <Button title="Save hours" icon="checkmark" disabled={!hours} onPress={saveHours} />
          </Card>
        </>
      ) : null}

      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        <ListItem icon="time-outline" title="Order history" subtitle="Past and cancelled orders" onPress={() => router.push('/history')} />
        <Divider inset={48} />
        <ListItem icon="chatbubble-ellipses-outline" title="Partner support" subtitle="Payouts, menu, documents" onPress={() => router.push('/support/new')} />
      </Card>

      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        <ListItem icon="shield-checkmark-outline" title="Privacy Policy" onPress={() => void Linking.openURL(`${env.webUrl}/privacy`)} />
        <Divider inset={48} />
        <ListItem icon="document-text-outline" title="Terms of Service" onPress={() => void Linking.openURL(`${env.webUrl}/terms`)} />
      </Card>

      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        {config.updateAvailable && config.apkUrl ? (
          <>
            <ListItem
              icon="cloud-download-outline"
              title={`Update to v${config.latestVersion}`}
              subtitle={config.releaseNotes ?? 'Tap to download the latest APK'}
              onPress={() => void Linking.openURL(config.apkUrl!)}
            />
            <Divider inset={48} />
          </>
        ) : null}
        <ListItem icon="log-out-outline" title="Sign out" chevron={false} onPress={() => void signOut()} />
        <Divider inset={48} />
        <ListItem icon="trash-outline" title="Delete account" destructive chevron={false} onPress={deleteAccount} />
      </Card>

      <View style={{ alignItems: 'center', gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.xl, opacity: 0.8 }}>
        <Logo size={28} />
        <Text variant="caption" subtle>Bocardo Partner v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </View>
    </Screen>
  );
}
