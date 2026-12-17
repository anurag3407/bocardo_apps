import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getRidersActiveQueryKey, getRidersCurrentOfferQueryKey, getRidersMeQueryKey, ridersOffline, ridersOnline, useRidersActive, useRidersCurrentOffer, useRidersMe } from '@/core/api/generated/rider/rider';
import { currentPosition, ensureTrackingPermissions, lastKnownPosition, startTracking, stopTracking, syncCurrentLocation } from '@/core/location/background-tracking';
import { isBatteryRestricted, requestUnrestrictedBattery } from '@/core/power/battery-optimization';
import { PowerSetupCard } from '@/features/power/PowerSetupCard';
import { DeliveryMap } from '@/core/maps/delivery-map';
import { pollWhileRealtime, useRealtime } from '@/core/realtime/use-realtime';
import { TripPanel } from '@/features/trip/TripPanel';
import { formatPaise } from '@/lib/format';
import { Button, Card, elevation, ErrorState, Icon, Loading, Logo, radius, Row, Screen, spacing, Text, Toggle, useTheme } from '@/ui';
import { ApplyScreen } from '../onboarding/ApplyScreen';
import { RiderKycStatusView } from '../onboarding/RiderKycStatusView';
import { useSession } from '@/core/auth/session-store';
import { mayReceiveOffer } from './duty-policy';
import { OfferModal } from './OfferModal';
import { track } from '@/core/telemetry';

export function DutyScreen() {
  const t = useTheme();
  const qc = useQueryClient();
  const me = useRidersMe({ query: { refetchOnWindowFocus: 'always', refetchInterval: (query) => query.state.data?.isOnline ? 60_000 : false } });
  const approved = me.data?.kycStatus === 'approved';
  const changing = useRef(false);
  const [toggling, setToggling] = useState(false);
  const [trackingIssue, setTrackingIssue] = useState<string | null>(null);
  const [editingKyc, setEditingKyc] = useState(false);
  const online = !!me.data?.isOnline;
  const refreshAll = useCallback(() => {
    void qc.invalidateQueries({ queryKey: getRidersCurrentOfferQueryKey() });
    void qc.invalidateQueries({ queryKey: getRidersActiveQueryKey() });
  }, [qc]);
  // offers and trip changes are pushed on this channel; a resubscribe refetches what it missed
  const live = useRealtime(me.data ? `rider:${me.data.id}` : null, refreshAll, { onSubscribed: refreshAll });

  const expectedId = me.data?.currentOrderId;
  const checkingOrders = approved && (online || !!expectedId);
  const active = useRidersActive({
    query: { enabled: checkingOrders, refetchInterval: pollWhileRealtime(live, 20_000, 60_000), refetchOnWindowFocus: 'always' },
  });
  const trip = checkingOrders ? active.data?.order : null;
  const hasTrip = !!trip;
  const checkingTrip = !active.data || (!!expectedId && trip?.id !== expectedId);
  const canReceive = mayReceiveOffer({
    approved, online, checkingTrip, hasTrip, changingDuty: toggling,
    syncFailed: !!active.error || !!me.error || !!trackingIssue,
  });
  const offer = useRidersCurrentOffer({
    query: { enabled: canReceive, refetchInterval: pollWhileRealtime(live, 5_000, 15_000), refetchOnWindowFocus: 'always', staleTime: 0 },
  });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [myCoord, setMyCoord] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!online || !approved || hasTrip) return;
    let cancelled = false;
    void lastKnownPosition()
      .then((last) => last ?? currentPosition())
      .then((pos) => {
        if (!cancelled && pos) setMyCoord(pos);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [online, approved, hasTrip]);

  // Cancellation or reassignment may arrive before the profile update.
  useEffect(() => {
    if (!checkingOrders || !active.data || (expectedId ?? null) === (active.data.order?.id ?? null)) return;
    void qc.invalidateQueries({ queryKey: getRidersMeQueryKey() });
  }, [active.data, active.dataUpdatedAt, checkingOrders, expectedId, qc]);

  // One effect owns GPS mode changes and recovers the native service after a process kill.
  const riderId = me.data?.id;
  useEffect(() => {
    if (!riderId) return;
    if (!online || !approved) {
      if (!changing.current) void stopTracking().catch(() => undefined);
      return;
    }
    let cancelled = false;
    const resume = async () => {
      try {
        await startTracking(hasTrip ? 'active' : 'idle');
        if (!cancelled) {
          setTrackingIssue(null);
          await syncCurrentLocation();
        }
      } catch (e) {
        if (!cancelled) setTrackingIssue(errorMessage(e));
      }
    };
    void resume();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !changing.current) void resume();
    });
    return () => { cancelled = true; sub.remove(); };
  }, [online, hasTrip, approved, riderId]);

  if (me.isLoading) return <Loading label="Checking your shift…" />;
  if (!me.data) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  const rider = me.data;

  if (rider.kycStatus !== 'approved') {
    if (editingKyc) {
      return (
        <ApplyScreen
          initialProfile={rider}
          onComplete={() => {
            setEditingKyc(false);
            void me.refetch();
          }}
          onCancel={() => setEditingKyc(false)}
        />
      );
    }
    return (
      <RiderKycStatusView
        rider={rider}
        onRefresh={() => void me.refetch()}
        onEdit={() => setEditingKyc(true)}
      />
    );
  }

  const toggle = async (next: boolean) => {
    if (changing.current || next === online || (!next && (hasTrip || expectedId))) return;
    changing.current = true;
    setToggling(true);
    const owner = useSession.getState().session?.user?.id;
    const stillMine = () => !!owner && useSession.getState().session?.user?.id === owner;
    try {
      if (next && await isBatteryRestricted()) {
        const proceed = await new Promise<boolean>((resolve) =>
          Alert.alert(
            'Battery saver may stop tracking',
            'Allow Bocardo to run in the background so you do not miss orders.',
            [
              { text: 'Allow', onPress: () => void requestUnrestrictedBattery().then(() => resolve(true), () => resolve(false)) },
              { text: 'Go online anyway', onPress: () => resolve(true) },
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          ),
        );
        if (!proceed || !stillMine()) return;
      }
      let profile;
      if (next) {
        await ensureTrackingPermissions();
        const pos = await currentPosition();
        if (!stillMine()) return;
        setMyCoord(pos);
        profile = await ridersOnline(pos);
        if (!stillMine()) return;
        try {
          await startTracking(profile.currentOrderId ? 'active' : 'idle');
        } catch (trackErr) {
          if (stillMine()) await ridersOffline().catch(() => undefined);
          throw trackErr;
        }
      } else {
        profile = await ridersOffline();
        if (!stillMine()) return;
        setMyCoord(null);
        await stopTracking().catch(() => Alert.alert('Location settings', 'You are offline. Check your phone’s location settings if the tracking indicator stays on.'));
      }
      if (!stillMine()) return;
      const keys = [getRidersMeQueryKey(), getRidersCurrentOfferQueryKey(), getRidersActiveQueryKey()];
      await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
      if (!stillMine()) return;
      setTrackingIssue(null);
      qc.setQueryData(getRidersCurrentOfferQueryKey(), { offer: null });
      if (!profile.currentOrderId) qc.setQueryData(getRidersActiveQueryKey(), { order: null });
      qc.setQueryData(getRidersMeQueryKey(), profile);
      if (profile.isOnline) refreshAll();
      track(next ? 'rider_went_online' : 'rider_went_offline', { has_trip: hasTrip });
    } catch (e) {
      if (!stillMine()) return;
      if (next) await stopTracking().catch(() => undefined);
      void qc.invalidateQueries({ queryKey: getRidersMeQueryKey() });
      refreshAll();
      Alert.alert(next ? 'Could not go online' : 'Could not go offline', errorMessage(e));
    } finally {
      changing.current = false;
      setToggling(false);
    }
  };

  const pendingOffer = canReceive && !offer.error && offer.data?.offer && offer.data.offer.offerId !== dismissed ? offer.data.offer : null;
  const syncError = me.error || (checkingOrders && active.error) || (canReceive && offer.error);
  const cashNearLimit = rider.cashLimitPaise > 0 && rider.cashInHandPaise >= rider.cashLimitPaise * 0.8;

  const cashShare = rider.cashLimitPaise ? Math.max(0, Math.min(1, rider.cashInHandPaise / rider.cashLimitPaise)) : 0;
  const firstName = rider.fullName?.split(' ')[0];

  return (
    <Screen scroll tone="surface" edges={['top', 'left', 'right']} refreshing={me.isRefetching} onRefresh={() => { void me.refetch(); refreshAll(); }}>
      <Row justify="space-between">
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" muted>{firstName ? `Hi ${firstName}` : 'Welcome back'}</Text>
          <Text variant="title">{hasTrip ? 'Current delivery' : syncError ? 'Check your connection' : online ? 'On duty' : 'Start your shift'}</Text>
        </View>
        <Logo size={36} />
      </Row>

      <View style={[styles.duty, { backgroundColor: online ? t.sky : t.ink }]}>
        <View style={[styles.dutyIcon, { backgroundColor: online ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.1)' }]}>
          <Icon name={online ? 'radio' : 'power'} size={26} color={online ? t.ink : t.textInverse} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" color={online ? t.ink : t.textInverse}>{toggling ? 'Updating…' : online ? "You're online" : "You're offline"}</Text>
          <Text variant="caption" color={online ? t.ink : t.textInverse} style={{ opacity: 0.8 }}>
            {hasTrip && online ? 'Finish the trip to go offline' : online ? trackingIssue ? 'Check location permissions' : 'Location is shared while on duty' : hasTrip ? 'Go online to resume live tracking' : 'Go online to start earning'}
          </Text>
        </View>
        <Toggle value={online} disabled={toggling || (online && (hasTrip || !!expectedId))} onValueChange={toggle} tone="success" accessibilityLabel="Available for delivery orders" />
      </View>

      {online && trackingIssue ? (
        <Card style={{ gap: spacing.sm }}>
          <Text variant="subheading" color={t.warningText}>Location sharing paused</Text>
          <Text muted>{trackingIssue}</Text>
          <Button kind="outline" title="Open settings" icon="settings-outline"
            onPress={() => void Linking.openSettings().catch(() => Alert.alert('Could not open settings', 'Open your phone settings and choose Bocardo Rider.'))} />
        </Card>
      ) : null}
      {syncError ? (
        <Card style={{ gap: spacing.sm }}>
          <Text variant="subheading" color={t.warningText}>Updates paused</Text>
          <Text muted>{hasTrip ? 'Showing the last trip update. Check the order before handing over the package.' : 'We can’t check for deliveries right now.'}</Text>
          <Button kind="outline" title="Refresh shift" icon="refresh" onPress={() => { void me.refetch(); refreshAll(); }} />
        </Card>
      ) : null}
      {checkingOrders && checkingTrip && !hasTrip && !syncError ? <Loading label="Checking for an active delivery…" /> : null}
      {trip ? <TripPanel key={trip.id} order={trip} stale={!!active.error} /> : null}
      {!hasTrip ? <PowerSetupCard /> : null}

      <Card style={{ gap: spacing.sm }}>
        <Row justify="space-between" style={{ flexWrap: 'wrap' }}>
          <Row gap={spacing.sm}>
            <Icon name="cash" size={18} color={cashNearLimit ? t.dangerText : t.successText} />
            <Text variant="subheading">Cash in hand</Text>
          </Row>
          <Text variant="subheading">{formatPaise(rider.cashInHandPaise)} <Text variant="caption" muted>/ {formatPaise(rider.cashLimitPaise)}</Text></Text>
        </Row>
        <View style={[styles.track, { backgroundColor: t.surface }]}>
          <View style={[styles.fill, { width: `${Math.round(cashShare * 100)}%`, backgroundColor: cashNearLimit ? t.danger : t.success }]} />
        </View>
        {cashNearLimit ? <Text variant="caption" color={t.dangerText}>Deposit at a hub to keep getting cash orders.</Text> : null}
      </Card>

      {canReceive && !offer.error && !pendingOffer ? (
        <View style={styles.mapWrap}>
          <DeliveryMap center={myCoord ?? undefined} markers={[]} showUserLocation height={340} />
          <View style={[styles.searching, { backgroundColor: t.surfaceRaised }, elevation(2, t)]}>
            <ActivityIndicator color={t.brand} size="small" />
            <Text variant="label" style={{ flexShrink: 1 }}>Looking for orders nearby…</Text>
          </View>
        </View>
      ) : null}
      {!online && !hasTrip ? (
        <Card variant="tinted" style={{ gap: spacing.sm }}>
          <Row gap={spacing.sm}>
            <Icon name="bulb" size={18} color={t.brandText} />
            <Text variant="subheading" color={t.brandText}>Tip</Text>
          </Row>
          <Text muted>Keep location on and your phone charged while online so you never miss a delivery request.</Text>
        </Card>
      ) : null}

      {pendingOffer ? (
        <OfferModal
          key={pendingOffer.offerId}
          offer={pendingOffer}
          onResolved={() => {
            setDismissed(pendingOffer.offerId);
            refreshAll();
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  duty: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.lg, padding: spacing.lg },
  dutyIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  mapWrap: { borderRadius: radius.lg, overflow: 'hidden' },
  searching: { position: 'absolute', top: spacing.md, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.pill, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
});
