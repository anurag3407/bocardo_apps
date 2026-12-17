import { useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Alert, StyleSheet, useWindowDimensions, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getOrdersDetailQueryKey, ordersCancel, ordersPaymentSession, useOrdersDetail } from '@/core/api/generated/orders/orders';
import { useUsersMe } from '@/core/api/generated/users/users';
import { DeliveryMap } from '@/core/maps/delivery-map';
import type { MapMarker } from '@/core/maps/map-types';
import { CheckoutCancelled, CheckoutUncertainError, openCheckout } from '@/core/payments/checkout';
import { startCall } from '@/core/calls/start-call';
import { pollWhileRealtime, useRealtime } from '@/core/realtime/use-realtime';
import { isPlaced } from '@/features/cart/checkout-policy';
import { useCart } from '@/features/cart/cart-store';
import { checkOrderPaidViaWebhook, verifyPaymentWithRetry } from '@/features/cart/verify-payment';
import * as Crypto from 'expo-crypto';
import { formatPaise, formatTime, minutesUntil } from '@/lib/format';
import { Art, Badge, Button, Card, Divider, ErrorState, Icon, IconBadge, IconButton, ListItem, Loading, radius, RatingBadge, Row, Screen, spacing, Text, useTheme, VegMark, type ArtName } from '@/ui';
import { RateOrder } from './RateOrder';
import { ACTIVE_STATUSES, statusHeadline } from './status-copy';
import { useReorder } from './use-reorder';

const TRACK_LABELS = ['Placed', 'Preparing', 'On the way', 'Delivered'];
const TRACK_STEP: Record<string, number> = { PLACED: 0, ACCEPTED: 1, READY: 1, PICKED_UP: 2, DELIVERED: 3 };

// Android only supports three Alert buttons, including the cancel action.
const CANCEL_REASONS = ['Ordered by mistake', 'Other'];

export function OrderScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const me = useUsersMe();
  const cart = useCart();
  const [riderLive, setRiderLive] = useState<{ lat: number; lng: number } | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const paymentInFlight = useRef(false);
  const awaiting = cart.awaitingIds.includes(id);
  usePreventRemove(busy);
  const { reorderingId, reorderOrder } = useReorder();

  const refreshOrder = () => void qc.invalidateQueries({ queryKey: getOrdersDetailQueryKey(id) });
  const live = useRealtime(
    `order:${id}`,
    (event, payload) => {
      if (event === 'rider_location') {
        const lat = Number(payload.lat);
        const lng = Number(payload.lng);
        if (payload.lat != null && payload.lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) setRiderLive({ lat, lng });
      }
      if (event === 'order_updated') refreshOrder();
    },
    // status changes sent while the channel was down are lost; catch up on (re)subscribe
    { onSubscribed: refreshOrder },
  );

  const order = useOrdersDetail(id, {
    query: {
      // polling is the fallback when realtime drops; poll faster while awaiting webhook capture
      refetchInterval: (q) => {
        const status = q.state.data?.status;
        if (!status || !ACTIVE_STATUSES.includes(status)) return false;
        return status === 'PAYMENT_PENDING' ? 3_000 : pollWhileRealtime(live, 15_000, 45_000);
      },
    },
  });

  const status = order.data?.status;
  const settlePayment = cart.settlePayment;
  const ownsPending = cart.pendingOrder?.orderId === id;
  useEffect(() => {
    if (!status || status === 'PAYMENT_PENDING' || (!awaiting && !ownsPending)) return;
    settlePayment(id, isPlaced(status));
    void qc.invalidateQueries({ queryKey: ['/orders'] });
  }, [status, id, awaiting, ownsPending, qc, settlePayment]);

  if (order.isLoading) return <Loading label="Checking your order…" />;
  if (order.error || !order.data) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;
  const o = order.data;
  const checking = awaiting && o.status === 'PAYMENT_PENDING';
  const headline = checking
    ? { title: 'Checking payment', subtitle: 'Do not pay again. This screen will update when payment is confirmed.' }
    : statusHeadline(o);
  const active = ACTIVE_STATUSES.includes(o.status);
  const eta = minutesUntil(o.estimatedDeliveryAt);
  const riderPos = riderLive ?? (o.rider?.lat != null && o.rider?.lng != null ? { lat: o.rider.lat, lng: o.rider.lng } : null);

  const markers: MapMarker[] = [
    { id: 'restaurant', kind: 'restaurant', lat: o.restaurant.lat, lng: o.restaurant.lng },
    { id: 'home', kind: 'home', lat: o.deliveryAddress.lat, lng: o.deliveryAddress.lng },
    ...(riderPos && o.dispatchStatus !== 'DONE' ? [{ id: 'rider', kind: 'rider' as const, ...riderPos }] : []),
  ];

  const refresh = () => qc.invalidateQueries({ queryKey: getOrdersDetailQueryKey(id) });

  const pay = async () => {
    if (paymentInFlight.current || useCart.getState().awaitingIds.includes(id) || o.status !== 'PAYMENT_PENDING') return;
    paymentInFlight.current = true;
    setBusy(true);
    try {
      const session = await ordersPaymentSession(id);
      if (session.amountPaise !== o.pricing.totalPaise || session.currency !== 'INR') {
        Alert.alert('The amount changed', 'Check the new total before trying again.');
        return;
      }
      cart.markAwaiting(id);
      let paid;
      try {
        paid = await openCheckout(session, {
          name: me.data?.fullName,
          phone: me.data?.phone,
          description: `Order #${o.shortCode}`,
        });
      } catch (e) {
        if (!(e instanceof CheckoutUncertainError)) cart.unmarkAwaiting(id);
        throw e;
      }
      await verifyPaymentWithRetry(id, paid);
      // Only a terminal API status settles the cart. Keep "Pay" hidden while waiting for capture.
    } catch (e) {
      if (e instanceof CheckoutUncertainError) {
        await checkOrderPaidViaWebhook(id);
      } else if (!(e instanceof CheckoutCancelled)) {
        Alert.alert('Payment update', errorMessage(e));
      }
    } finally {
      void qc.invalidateQueries({ queryKey: ['/orders'] });
      void refresh();
      paymentInFlight.current = false;
      setBusy(false);
    }
  };

  const cancel = () =>
    Alert.alert('Cancel order?', 'Why do you want to cancel?', [
      ...CANCEL_REASONS.map((reason) => ({
        text: reason,
        onPress: async () => {
          try {
            await ordersCancel(id, { reason }, { headers: { 'Idempotency-Key': Crypto.randomUUID() } });
            void qc.invalidateQueries({ queryKey: ['/orders'] });
            await refresh();
          } catch (e) {
            Alert.alert("Couldn't cancel", errorMessage(e));
          }
        },
      })),
      { text: 'Keep order', style: 'cancel' as const },
    ]);

  const failed = ['CANCELLED', 'REJECTED', 'UNDELIVERED', 'PAYMENT_FAILED'].includes(o.status);
  const delivered = o.status === 'DELIVERED';
  const heroFg = failed ? t.dangerText : t.ink;
  const step = TRACK_STEP[o.status] ?? -1;
  // dashed guide: restaurant → rider (if moving) → you. Drawn locally, no Directions API call.
  const route = [
    { lat: o.restaurant.lat, lng: o.restaurant.lng },
    ...(riderPos && o.status === 'PICKED_UP' ? [riderPos] : []),
    { lat: o.deliveryAddress.lat, lng: o.deliveryAddress.lng },
  ];
  const heroArt: ArtName = delivered ? 'done' : o.status === 'PICKED_UP' ? 'scooter' : o.status === 'PAYMENT_PENDING' ? 'bag' : 'cloche';

  return (
    <Screen scroll tone="surface" edges={['bottom']} refreshing={order.isRefetching} onRefresh={() => order.refetch()} contentStyle={{ gap: spacing.md }}>
      <Stack.Screen options={{ title: `Order #${o.shortCode}` }} />
      <View style={[styles.hero, { backgroundColor: failed ? t.dangerSoft : delivered ? t.lime : t.sky }]}>
        <Row gap={spacing.md} style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: spacing.xs }}>
            <Text variant="title" color={heroFg}>{headline.title}</Text>
            <Text color={heroFg} style={{ opacity: 0.85 }}>{headline.subtitle}</Text>
          </View>
          {failed ? <IconBadge name="close-circle" size={52} background={t.surfaceRaised} color={t.dangerText} /> : <Art name={heroArt} size={68} motion={checking ? 'loading' : 'pop'} />}
        </Row>
        {active && eta !== null && o.status !== 'PAYMENT_PENDING' ? (
          <View style={[styles.eta, { backgroundColor: t.surfaceRaised }]}>
            <Icon name="time" size={18} color={t.successText} />
            <Text variant="subheading" style={{ flex: 1 }}>{eta > 0 ? `Estimated arrival in ${eta} min` : 'Waiting for an updated arrival time'}</Text>
          </View>
        ) : null}
        {step >= 0 ? (
          <View style={styles.track} accessible accessibilityLabel={`Step ${step + 1} of ${TRACK_LABELS.length}: ${TRACK_LABELS[step]}`}>
            {TRACK_LABELS.map((label, i) => (
              <View key={label} style={{ flex: 1, gap: 6 }}>
                <View style={[styles.trackBar, { backgroundColor: i <= step ? t.ink : 'rgba(10,32,40,0.16)' }]} />
                <Text variant="caption" color={heroFg} style={{ fontSize: 11, fontWeight: i === step ? '800' : '500', opacity: i <= step ? 1 : 0.85 }}>{label}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {active && o.status !== 'PAYMENT_PENDING' ? (
        <View style={styles.map}>
          <DeliveryMap markers={markers} route={route} fitToMarkers height={260} />
        </View>
      ) : null}

      {o.status === 'PAYMENT_PENDING' && !checking ? <Button size="lg" title="Complete payment" trailing={formatPaise(o.pricing.totalPaise)} loading={busy} onPress={pay} /> : null}

      {o.deliveryOtp ? (
        <Card style={{ backgroundColor: t.sunSoft }}>
          <Row justify="space-between" gap={spacing.md} style={width / fontScale < 400 ? { flexDirection: 'column', alignItems: 'flex-start' } : undefined}>
            <View style={{ flexShrink: 1, gap: 2 }}>
              <Row gap={6}>
                <Icon name="key" size={16} color={t.warningText} />
                <Text variant="subheading" color={t.text}>Delivery OTP</Text>
              </Row>
              <Text variant="caption" muted>Share only when you receive your order</Text>
            </View>
            <View style={styles.otp}>
              {o.deliveryOtp.split('').map((d, i) => (
                <View key={i} style={[styles.otpDigit, { backgroundColor: t.surfaceRaised }]}>
                  <Text variant="title" style={{ fontSize: 20 }}>{d}</Text>
                </View>
              ))}
            </View>
          </Row>
        </Card>
      ) : null}

      {o.rider ? (
        <Card>
          <Row gap={spacing.md}>
            <Art name="scooter" size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="heading">{o.rider.name ?? 'Delivery partner'}</Text>
              <Row gap={6}>
                <RatingBadge value={o.rider.ratingAvg} size="sm" />
                {o.rider.vehicleNumber ? <Text variant="caption" muted>{o.rider.vehicleNumber}</Text> : null}
              </Row>
            </View>
            {active ? <IconButton name="call" label="Call delivery partner" onPress={() => void startCall(id, 'rider')} background={t.successSoft} color={t.successText} size={44} /> : null}
          </Row>
        </Card>
      ) : null}

      {o.deliveryProofUrl ? (
        <Card style={{ gap: spacing.sm }}>
          <Row gap={spacing.sm}>
            <Icon name="camera" size={18} color={t.brandText} />
            <Text variant="heading">{o.status === 'DELIVERED' ? 'Delivered here' : 'Delivery partner reached your door'}</Text>
          </Row>
          <Image source={o.deliveryProofUrl} style={{ width: '100%', height: 220, borderRadius: radius.md }} contentFit="cover" accessibilityLabel="Photo of the delivered package" />
        </Card>
      ) : null}

      {o.canRate ? <RateOrder orderId={id} hasRider={!!o.rider} onDone={refresh} /> : null}

      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.md}>
          <IconBadge name="restaurant" size={40} shape="square" />
          <View style={{ flex: 1 }}>
            <Text variant="heading">{o.restaurant.name}</Text>
            <Text variant="caption" muted>Order #{o.shortCode}</Text>
          </View>
          {['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status) ? (
            <IconButton name="call-outline" label="Call restaurant" onPress={() => void startCall(id, 'restaurant')} background={t.brandSoft} color={t.brandText} size={40} />
          ) : null}
        </Row>
        <Divider />
        {o.items.map((i, idx) => (
          <Row key={idx} justify="space-between" gap={spacing.md}>
            <Row gap={spacing.sm} style={{ flex: 1 }}>
              <VegMark veg={i.isVeg} />
              <Text style={{ flex: 1 }}>
                <Text variant="subheading" color={t.brandText}>{i.quantity} × </Text>
                {i.name}{i.variantName ? ` (${i.variantName})` : ''}
              </Text>
            </Row>
            <Text>{formatPaise(i.lineTotalPaise)}</Text>
          </Row>
        ))}
        <View style={[styles.dashed, { borderColor: t.border }]} />
        <Row justify="space-between">
          <View>
            <Text variant="heading">Total</Text>
            <Text variant="caption" muted>{o.paymentMethod === 'cod' ? 'Cash on delivery' : o.paymentStatus === 'captured' ? 'Paid online' : 'Payment: ' + o.paymentStatus.replace(/_/g, ' ')}</Text>
          </View>
          <Text variant="heading">{formatPaise(o.pricing.totalPaise)}</Text>
        </Row>
        {o.paymentStatus === 'refunded' || o.paymentStatus === 'partially_refunded' ? <Badge label={o.paymentStatus.replace('_', ' ')} tone="success" icon="return-down-back" /> : null}
      </Card>

      <Card style={{ gap: 0 }}>
        <Text variant="heading" style={{ marginBottom: spacing.md }}>Order timeline</Text>
        {o.timeline.map((e, i) => {
          const last = i === o.timeline.length - 1;
          return (
            <View key={i} style={styles.step}>
              <View style={{ alignItems: 'center', width: 16 }}>
                <View style={[styles.stepDot, { backgroundColor: last ? t.brand : t.success, borderColor: last ? t.brandSoft : t.successSoft }]} />
                {!last ? <View style={[styles.stepLine, { backgroundColor: t.border }]} /> : null}
              </View>
              <Row justify="space-between" style={{ flex: 1, alignItems: 'flex-start', paddingBottom: last ? 0 : spacing.lg }}>
                <Text variant={last ? 'subheading' : 'body'} muted={!last} style={{ textTransform: 'capitalize', flex: 1 }}>
                  {e.event.replace('STATUS_', '').replace('DISPATCH_', 'Rider ').replace('_', ' ').toLowerCase()}
                </Text>
                <Text variant="caption" subtle>{formatTime(e.at)}</Text>
              </Row>
            </View>
          );
        })}
        {o.cancelReason ? (
          <Row gap={spacing.sm} style={{ marginTop: spacing.md }}>
            <Icon name="information-circle" size={16} color={t.dangerText} />
            <Text variant="caption" color={t.dangerText} style={{ flex: 1 }}>{o.cancelReason}</Text>
          </Row>
        ) : null}
      </Card>

      {!active ? (
        <Button
          title="Reorder"
          icon="refresh"
          size="lg"
          loading={reorderingId === o.id}
          onPress={() => void reorderOrder(o)}
        />
      ) : null}

      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        <ListItem icon="chatbubble-ellipses" title="Need help with this order?" subtitle="Send a support request" onPress={() => router.push({ pathname: '/support/new', params: { orderId: id } })} />
        {o.canCancel && !checking && !busy ? (
          <>
            <Divider inset={48} />
            <ListItem icon="close-circle" title="Cancel order" destructive onPress={cancel} />
          </>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.xl, padding: spacing.lg, gap: spacing.lg, overflow: 'hidden' },
  track: { flexDirection: 'row', gap: spacing.sm },
  trackBar: { height: 5, borderRadius: 3 },
  eta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  map: { borderRadius: radius.lg, overflow: 'hidden' },
  otp: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  otpDigit: { minWidth: 34, minHeight: 42, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed' },
  step: { flexDirection: 'row', gap: spacing.md },
  stepDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 3, marginTop: 3 },
  stepLine: { width: 2, flex: 1, marginVertical: 2 },
});
