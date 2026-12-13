import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getRidersActiveQueryKey, getRidersCurrentOfferQueryKey, getRidersMeQueryKey, ridersOffline, ridersOnline, useRidersActive, useRidersCurrentOffer, useRidersMe } from '@/core/api/generated/rider/rider';
import { currentPosition, ensureTrackingPermissions, lastKnownPosition, setTrackingMode, startTracking, stopTracking, syncCurrentLocation } from '@/core/location/background-tracking';
import { isBatteryRestricted, requestUnrestrictedBattery } from '@/core/power/battery-optimization';
import { PowerSetupCard } from '@/features/power/PowerSetupCard';
import { DeliveryMap } from '@/core/maps/delivery-map';
import { pollWhileRealtime, useRealtime } from '@/core/realtime/use-realtime';
import { TripPanel } from '@/features/trip/TripPanel';
import { formatPaise } from '@/lib/format';
import { Card, elevation, ErrorState, Icon, Loading, Logo, radius, Row, Screen, spacing, Text, Toggle, useTheme } from '@/ui';
import { ApplyScreen } from '../onboarding/ApplyScreen';
import { RiderKycStatusView } from '../onboarding/RiderKycStatusView';
import { OfferModal } from './OfferModal';
import { track } from '@/core/telemetry';

export function DutyScreen() {
  const t = useTheme();
  const qc = useQueryClient();
  const me = useRidersMe();
  const [editingKyc, setEditingKyc] = useState(false);
  const online = !!me.data?.isOnline;
  const refreshAll = useCallback(() => {
    void qc.invalidateQueries({ queryKey: getRidersCurrentOfferQueryKey() });
    void qc.invalidateQueries({ queryKey: getRidersActiveQueryKey() });
  }, [qc]);
  // offers and trip changes are pushed on this channel; a resubscribe refetches what it missed
  const live = useRealtime(me.data ? `rider:${me.data.id}` : null, refreshAll, { onSubscribed: refreshAll });

  const active = useRidersActive({ query: { enabled: online, refetchInterval: pollWhileRealtime(live, 20_000, 60_000) } });
  const hasTrip = !!active.data?.order;
  // offers arrive by push + realtime; polling recovers ones missed while the app was killed
  // or the channel was down, so it only runs fast when realtime is not connected
  const offer = useRidersCurrentOffer({ query: { enabled: online && !hasTrip, refetchInterval: pollWhileRealtime(live, 5_000, 15_000) } });
  const [toggling, setToggling] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [myCoord, setMyCoord] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!online || hasTrip) return;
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
  }, [online, hasTrip]);

  // high-frequency GPS only while a customer is watching the trip
  useEffect(() => {
    if (online) void setTrackingMode(hasTrip ? 'active' : 'idle').catch(() => undefined);
  }, [online, hasTrip]);

  // A process kill / reboot clears the native location task but not the server's
  // online flag. Restart tracking on launch and emit an immediate heartbeat if stale.
  useEffect(() => {
    if (!online || me.data?.kycStatus !== 'approved') return;
    void startTracking(hasTrip ? 'active' : 'idle')
      .then(() => syncCurrentLocation())
      .catch((err) => Alert.alert('Location sharing stopped', errorMessage(err)));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncCurrentLocation();
    });
    return () => sub.remove();
  }, [online, hasTrip, me.data?.kycStatus]);

  if (me.isLoading) return <Loading />;
  if (me.error || !me.data) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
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
    if (next && (await isBatteryRestricted())) {
      const proceed = await new Promise<boolean>((resolve) =>
        Alert.alert(
          'Battery saver may stop tracking',
          'Allow Bocardo to run in the background so you do not miss orders.',
          [
            { text: 'Allow', onPress: () => void requestUnrestrictedBattery().finally(() => resolve(true)) },
            { text: 'Go online anyway', style: 'destructive', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      );
      if (!proceed) return;
    }
    setToggling(true);
    try {
      if (next) {
        await ensureTrackingPermissions();
        const pos = await currentPosition();
        setMyCoord(pos);
        await ridersOnline(pos);
        try {
          await startTracking(hasTrip ? 'active' : 'idle');
        } catch (trackErr) {
          await ridersOffline().catch(() => undefined);
          throw trackErr;
        }
      } else {
        await ridersOffline();
        await stopTracking();
      }
      track(next ? 'rider_went_online' : 'rider_went_offline', { has_trip: hasTrip });
      await qc.invalidateQueries({ queryKey: getRidersMeQueryKey() });
    } catch (e) {
      // Do not leave a foreground location service running for a rider the
      // server never marked online.
      if (next) await stopTracking().catch(() => undefined);
      Alert.alert(next ? 'Could not go online' : 'Could not go offline', errorMessage(e));
    } finally {
      setToggling(false);
    }
  };

  const pendingOffer = offer.data?.offer && offer.data.offer.offerId !== dismissed ? offer.data.offer : null;
  const cashNearLimit = rider.cashInHandPaise >= rider.cashLimitPaise * 0.8;

  const cashShare = rider.cashLimitPaise ? Math.min(1, rider.cashInHandPaise / rider.cashLimitPaise) : 0;
  const firstName = rider.fullName?.split(' ')[0];

  return (
    <Screen scroll tone="surface" refreshing={me.isRefetching} onRefresh={() => { void me.refetch(); refreshAll(); }}>
      <Row justify="space-between">
        <View style={{ gap: 2 }}>
          <Text variant="caption" muted>{firstName ? `Hi ${firstName} 👋` : 'Welcome back'}</Text>
          <Text variant="title">{hasTrip ? 'On a trip' : online ? 'Ready for orders' : 'Start your shift'}</Text>
        </View>
        <Logo size={36} />
      </Row>

      <View style={[styles.duty, { backgroundColor: online ? t.success : t.ink }]}>
        <View style={[styles.dutyIcon, { backgroundColor: online ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.1)' }]}>
          <Icon name={online ? 'radio' : 'power'} size={26} color={t.textInverse} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" color={t.textInverse}>{online ? "You're online" : "You're offline"}</Text>
          <Text variant="caption" color={t.textInverse} style={{ opacity: 0.8 }}>
            {hasTrip ? 'Finish the trip to go offline' : online ? 'You will receive delivery requests' : 'Go online to start earning'}
          </Text>
        </View>
        <Toggle value={online} disabled={toggling || hasTrip} onValueChange={toggle} tone="success" accessibilityLabel="Available for delivery orders" />
      </View>

      <PowerSetupCard />

      <Card style={{ gap: spacing.sm }}>
        <Row justify="space-between">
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

      {online && hasTrip ? <TripPanel order={active.data!.order!} /> : null}
      {online && !hasTrip ? (
        <View style={styles.mapWrap}>
          <DeliveryMap center={myCoord ?? undefined} markers={[]} showUserLocation height={340} />
          <View style={[styles.searching, { backgroundColor: t.surfaceRaised }, elevation(2, t)]}>
            <ActivityIndicator color={t.brand} size="small" />
            <Text variant="label">Looking for orders near you…</Text>
          </View>
        </View>
      ) : null}
      {!online ? (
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
          onResolved={(accepted) => {
            setDismissed(pendingOffer.offerId);
            if (!accepted) refreshAll();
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
