import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { errorMessage, isApiError } from '@/core/api/api-error';
import type { ActiveRiderOrderDto, RiderOrder, RiderProfile } from '@/core/api/generated/model';
import {
  getRidersActiveQueryKey,
  getRidersEarningsQueryKey,
  getRidersHistoryQueryKey,
  getRidersMeQueryKey,
  ridersArrivedDrop,
  ridersArrivedRestaurant,
  ridersDeliver,
  ridersPickedUp,
  ridersSos,
  ridersUndeliverable,
} from '@/core/api/generated/rider/rider';
import { useSession } from '@/core/auth/session-store';
import { startCall } from '@/core/calls/start-call';
import { currentPosition, navigationFallbackUrl, navigationUrl } from '@/core/location/background-tracking';
import {
  type DoorstepDraft,
  captureDoorstepPhoto,
  clearDoorstepDraft,
  loadDoorstepDraft,
  saveDoorstepDraft,
  uploadDoorstepPhoto,
} from '@/core/proof/delivery-photo';
import { DeliveryMap } from '@/core/maps/delivery-map';
import { formatPaise } from '@/lib/format';
import { Badge, Button, Card, Icon, IconBadge, IconButton, Input, radius, Row, spacing, Text, Toggle, useTheme } from '@/ui';
import { track } from '@/core/telemetry';
import { canCompleteDelivery, cleanOtp } from '../duty/duty-policy';

const idem = () => ({ headers: { 'Idempotency-Key': Crypto.randomUUID() } });

/** Step-by-step trip: restaurant → pickup → customer → OTP hand-off. */
export function TripPanel({ order: o, stale }: { order: RiderOrder; stale?: boolean }) {
  const t = useTheme();
  const qc = useQueryClient();
  const riderId = useSession((s) => s.session?.user?.id);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<DoorstepDraft | null>(null);
  const [cashConfirmed, setCashConfirmed] = useState(false);
  const lock = useRef(false);
  const sosLock = useRef(false);
  const [sendingSos, setSendingSos] = useState(false);
  const cashDue = o.paymentMethod === 'cod' && o.collectPaise > 0;
  const activeKey = getRidersActiveQueryKey();
  const ownSession = () => !!riderId && useSession.getState().session?.user?.id === riderId;
  const activeStep = () => {
    const current = qc.getQueryData<ActiveRiderOrderDto>(activeKey)?.order;
    return ownSession() && current?.id === o.id && current.dispatchStatus === o.dispatchStatus;
  };
  const [uploading, setUploading] = useState(false);
  const toRestaurant = o.dispatchStatus === 'ASSIGNED' || o.dispatchStatus === 'AT_RESTAURANT';
  const target = toRestaurant ? o.restaurant : o.dropAddress;

  const run = async (fn: () => Promise<RiderOrder>, event: string) => {
    if (stale || lock.current || !activeStep()) return;
    lock.current = true;
    setBusy(true);
    try {
      const updated = await fn();
      if (!ownSession()) return;
      const done = updated.status === 'DELIVERED' || updated.status === 'UNDELIVERED';
      if (done && riderId) await clearDoorstepDraft(riderId, o.id);
      await qc.cancelQueries({ queryKey: activeKey });
      if (!ownSession()) return;
      if (activeStep()) qc.setQueryData(activeKey, { order: done ? null : updated });
      if (done) {
        qc.setQueryData<RiderProfile>(getRidersMeQueryKey(), (profile) =>
          profile?.currentOrderId === o.id ? { ...profile, currentOrderId: null } : profile);
        void qc.invalidateQueries({ queryKey: getRidersMeQueryKey() });
        void qc.invalidateQueries({ queryKey: getRidersHistoryQueryKey() });
        void qc.invalidateQueries({ queryKey: getRidersEarningsQueryKey() });
      }
      track(event, { payment_method: o.paymentMethod });
    } catch (e) {
      if (!ownSession()) return;
      if (isApiError(e, 'OTP_MISMATCH')) setOtp('');
      Alert.alert('Could not update delivery', errorMessage(e));
    } finally {
      if (ownSession()) void qc.invalidateQueries({ queryKey: activeKey });
      lock.current = false;
      setBusy(false);
    }
  };

  const confirmPickup = () => {
    if (o.status === 'READY') return run(() => ridersPickedUp(o.id, idem()), 'rider_picked_up');
    Alert.alert('Food not marked ready', 'Only confirm once the restaurant has handed you the sealed package.', [
      { text: 'Wait', style: 'cancel' },
      { text: 'I have the package', onPress: () => run(() => ridersPickedUp(o.id, idem()), 'rider_picked_up') },
    ]);
  };

  // Keep the preview/draft scoped to this rider, order and doorstep step. A failed
  // upload must never block a retake, especially if the OS has evicted the file.
  const preparePhoto = async (retry?: DoorstepDraft) => {
    if (!riderId || lock.current || !activeStep()) return;
    lock.current = true;
    setUploading(true);
    try {
      let draft = retry;
      if (!draft) {
        const uri = await captureDoorstepPhoto();
        if (!uri || !activeStep()) return;
        draft = { uri };
        setPhoto(draft);
        // Persist the local file before waiting on GPS or the network.
        await saveDoorstepDraft(riderId, o.id, draft);
        const pos = await currentPosition(5_000).catch(() => null);
        if (!activeStep()) return;
        if (pos) draft = { uri, ...pos };
      }
      const path = await uploadDoorstepPhoto(riderId, o.id, draft.uri);
      if (!activeStep()) return;
      const uploaded = { ...draft, path };
      setPhoto(uploaded);
      await saveDoorstepDraft(riderId, o.id, uploaded);
    } catch (e) {
      if (activeStep()) Alert.alert('Photo not ready', errorMessage(e) + ' You can try again or take a new photo.');
    } finally {
      lock.current = false;
      setUploading(false);
    }
  };

  useEffect(() => {
    if (!riderId || o.dispatchStatus !== 'AT_DROP') return;
    let cancelled = false;
    void loadDoorstepDraft(riderId, o.id).then((draft) => {
      if (!cancelled && !lock.current && draft) setPhoto((current) => current ?? draft);
    });
    return () => { cancelled = true; };
  }, [riderId, o.id, o.dispatchStatus]);

  const proof = photo?.path ? { path: photo.path, lat: photo.lat, lng: photo.lng } : undefined;
  const photoMissing = o.proofPhotoRequired && !proof;
  const readyToFinish = canCompleteDelivery({
    otp, cashDue, cashConfirmed, photoRequired: o.proofPhotoRequired, photoUploaded: !!proof, uploading,
  });

  const unreachable = () => {
    if (lock.current) return;
    if (cashConfirmed) return Alert.alert('Cash marked collected', 'If you have collected payment, contact support before marking a failed delivery.');
    if (photoMissing) return Alert.alert('Photo needed', 'Take a photo of the door first as proof that you reached the address.');
    Alert.alert('Customer unreachable?', 'Call the customer first. You can mark undeliverable after waiting 10 minutes.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark undeliverable', style: 'destructive', onPress: () => run(() => ridersUndeliverable(o.id, { reason: 'Customer unreachable at doorstep', proof }, idem()), 'rider_marked_undeliverable') },
    ]);
  };

  const sos = () =>
    Alert.alert('Send an SOS?', 'Send your current location to Bocardo. For immediate danger, call 112 now.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send SOS',
        style: 'destructive',
        onPress: async () => {
          if (sosLock.current || !ownSession()) return;
          sosLock.current = true;
          setSendingSos(true);
          try {
            const pos = await currentPosition(5_000);
            if (!ownSession()) return;
            await ridersSos({ ...pos, orderId: o.id });
            // The API records an alert. It does not confirm anyone was dispatched.
            Alert.alert('SOS recorded', 'Bocardo has received your alert. For immediate help call 112.');
          } catch {
            Alert.alert('SOS not confirmed', 'If you are in danger, call 112 now.');
          } finally {
            sosLock.current = false;
            setSendingSos(false);
          }
        },
      },
    ]);

  const navigate = async () => {
    const primary = navigationUrl(target.lat, target.lng);
    const fallback = navigationFallbackUrl(target.lat, target.lng);
    try {
      await Linking.openURL(primary);
    } catch {
      if (primary !== fallback && await Linking.openURL(fallback).then(() => true, () => false)) return;
      Alert.alert('Could not open maps', 'Use the address shown above in your navigation app.');
    }
  };

  const step = { ASSIGNED: 0, AT_RESTAURANT: 1, PICKED: 2, AT_DROP: 3 }[o.dispatchStatus as string] ?? 0;
  const itemCount = o.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <View style={{ gap: spacing.md }}>
      <Card style={{ gap: spacing.md }}>
        <Row justify="space-between" style={{ flexWrap: 'wrap' }}>
          <View>
            <Text variant="overline" color={t.brandText}>Step {step + 1} of 4</Text>
            <Text variant="heading">Order #{o.shortCode}</Text>
          </View>
          <Button title="SOS" icon="warning" kind="danger" loading={sendingSos} onPress={sos} />
        </Row>
        <Row style={{ flexWrap: 'wrap' }}>
          <Badge label={cashDue ? `Collect ${formatPaise(o.collectPaise)}` : o.paymentMethod === 'cod' ? 'No cash due' : 'Prepaid'} tone={cashDue ? 'warning' : 'success'} icon={cashDue ? 'cash' : 'checkmark-circle'} />
        </Row>
        <View style={styles.steps}>
          {STEPS.map((label, i) => (
            <View key={label} style={{ flex: 1, gap: 6 }}>
              <View style={[styles.stepBar, { backgroundColor: i <= step ? t.brand : t.border }]} />
              <Text variant="caption" color={i === step ? t.text : t.textSubtle} style={{ fontWeight: i === step ? '700' : '400', fontSize: 12 }}>{label}</Text>
            </View>
          ))}
        </View>
      </Card>

      <View style={{ borderRadius: radius.lg, overflow: 'hidden' }}>
        <DeliveryMap
          markers={[
            { id: 'restaurant', kind: 'restaurant', lat: o.restaurant.lat, lng: o.restaurant.lng },
            { id: 'home', kind: 'home', lat: o.dropAddress.lat, lng: o.dropAddress.lng },
          ]}
          fitToMarkers
          showUserLocation
          height={220}
        />
      </View>

      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.md} style={{ alignItems: 'flex-start' }}>
          <IconBadge name={toRestaurant ? 'restaurant' : 'home'} size={44} background={toRestaurant ? t.brandSoft : t.limeSoft} color={toRestaurant ? t.brandText : t.successText} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="overline" muted>{toRestaurant ? 'Pickup from' : 'Deliver to'}</Text>
            <Text variant="heading">{toRestaurant ? o.restaurant.name : o.customer.name ?? 'Customer'}</Text>
            <Text variant="caption" muted>{toRestaurant ? o.restaurant.addressLine : [o.dropAddress.line1, o.dropAddress.line2, o.dropAddress.landmark].filter(Boolean).join(', ')}</Text>
          </View>
          {/* masked call: the customer's number is never shown to the rider */}
          <IconButton name="call" label={toRestaurant ? 'Call restaurant' : 'Call customer'} onPress={() => void startCall(o.id, toRestaurant ? 'restaurant' : 'customer')} size={44} background={t.successSoft} color={t.successText} />
        </Row>
        {!toRestaurant && o.customerNote ? (
          <Row gap={spacing.sm} style={[styles.note, { backgroundColor: t.sunSoft }]}>
            <Icon name="document-text" size={16} color={t.warningText} />
            <Text variant="label" style={{ flex: 1 }}>{o.customerNote}</Text>
          </Row>
        ) : null}
        <Button title="Navigate" icon="navigate" kind="secondary" onPress={() => void navigate()} />
      </Card>

      {o.dispatchStatus === 'ASSIGNED' ? <Button title="Arrived at restaurant" icon="flag" size="lg" disabled={stale} loading={busy} onPress={() => run(() => ridersArrivedRestaurant(o.id, idem()), 'rider_arrived_restaurant')} /> : null}

      {o.dispatchStatus === 'AT_RESTAURANT' ? (
        <>
          <Card style={{ gap: spacing.sm }}>
            <Row justify="space-between">
              <Text variant="heading" style={{ flex: 1 }}>Check the package</Text>
              <Badge label={`${itemCount} item${itemCount === 1 ? '' : 's'}`} tone="brand" />
            </Row>
            {o.items.map((i, idx) => (
              <Row key={idx} gap={spacing.sm}>
                <Text variant="subheading" color={t.brandText} style={{ minWidth: 28 }}>{i.quantity}×</Text>
                <Text style={{ flex: 1 }}>{i.name}{i.variantName ? ` (${i.variantName})` : ''}</Text>
              </Row>
            ))}
            <Row gap={spacing.sm} style={{ marginTop: spacing.xs }}>
              <Icon name={o.status === 'READY' ? 'checkmark-circle' : 'flame'} size={16} color={o.status === 'READY' ? t.successText : t.warningText} />
              <Text variant="caption" style={{ flex: 1 }} color={o.status === 'READY' ? t.successText : t.warningText}>{o.status === 'READY' ? 'Restaurant marked the order ready' : 'Food is still being prepared'}</Text>
            </Row>
          </Card>
          <Button title="Picked up" icon="bag-check" size="lg" disabled={stale} loading={busy} onPress={confirmPickup} />
        </>
      ) : null}

      {o.dispatchStatus === 'PICKED' ? <Button title="Arrived at customer" icon="flag" size="lg" disabled={stale} loading={busy} onPress={() => run(() => ridersArrivedDrop(o.id, idem()), 'rider_arrived_drop')} /> : null}

      {o.dispatchStatus === 'AT_DROP' ? (
        <Card style={{ gap: spacing.lg }}>
          {cashDue ? (
            <Row gap={spacing.sm} style={[styles.note, { backgroundColor: t.sunSoft }]}>
              <Icon name="cash" size={20} color={t.warningText} />
              <Text variant="subheading" style={{ flex: 1 }}>{formatPaise(o.collectPaise)} cash collected</Text>
              <Toggle value={cashConfirmed} disabled={busy} onValueChange={setCashConfirmed}
                accessibilityLabel={'Confirm cash collected: ' + formatPaise(o.collectPaise)} tone="success" />
            </Row>
          ) : null}
          <Input
            label="Delivery OTP from customer"
            keyboardType="number-pad"
            secureTextEntry
            autoComplete="off"
            editable={!busy}
            value={otp}
            onChangeText={(value) => setOtp(cleanOtp(value))}
            placeholder="••••"
            style={{ fontSize: 26, fontWeight: '800', letterSpacing: 14, textAlign: 'center' }}
          />
          <View style={{ gap: spacing.sm }}>
            <Row>
              {photo ? <Image source={photo.uri} style={styles.photo} contentFit="cover" cachePolicy="none" /> : null}
              <Button
                title={photo ? 'Retake photo' : o.proofPhotoRequired ? 'Take doorstep photo' : 'Add photo (optional)'}
                icon="camera"
                kind="secondary"
                loading={uploading}
                disabled={busy}
                onPress={() => void preparePhoto()}
                style={{ flex: 1 }}
              />
            </Row>
            {photo && !photo.path && !uploading ? (
              <Button title="Retry upload" kind="outline" disabled={busy} onPress={() => void preparePhoto(photo)} />
            ) : null}
            <Text variant="caption" muted>{proof ? 'Photo uploaded' : 'Show only the package and doorway. Keep faces and documents out of frame.'}</Text>
          </View>
          <Button
            title={photoMissing ? 'Photo required' : cashDue && !cashConfirmed ? 'Confirm cash first' : 'Complete delivery'}
            icon="checkmark-done"
            size="lg"
            disabled={stale || !readyToFinish}
            loading={busy}
            onPress={() =>
              run(async () => {
                const updated = await ridersDeliver(o.id, { otp, proof }, idem());
                setOtp('');
                return updated;
              }, 'rider_delivered')
            }
          />
          <Button title="Customer unreachable" kind="ghost" icon="person-remove-outline" disabled={stale || busy || uploading} onPress={unreachable} />
        </Card>
      ) : null}

      <Row gap={spacing.md}>
        <Row gap={spacing.sm} style={[styles.earn, { backgroundColor: t.limeSoft }]}>
          <Icon name="wallet" size={18} color={t.successText} />
          <Text variant="label" style={{ flex: 1 }}>You earn {formatPaise(o.payoutPaise)} on this trip</Text>
        </Row>
      </Row>
    </View>
  );
}

const STEPS = ['Arrive', 'Pick up', 'Travel', 'Hand over'];

const styles = StyleSheet.create({
  steps: { flexDirection: 'row', gap: spacing.xs },
  stepBar: { height: 4, borderRadius: 2 },
  note: { borderRadius: radius.md, padding: spacing.md, alignItems: 'center' },
  photo: { width: 52, height: 52, borderRadius: radius.sm },
  earn: { flex: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
});
