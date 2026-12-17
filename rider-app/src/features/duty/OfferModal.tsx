import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-store';
import { canRetryOffer, secondsUntil } from './duty-policy';
import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage, isApiError } from '@/core/api/api-error';
import type { RiderOffer, RiderProfile } from '@/core/api/generated/model';
import {
  getRidersActiveQueryKey,
  getRidersCurrentOfferQueryKey,
  getRidersMeQueryKey,
  ridersAccept,
  ridersReject,
} from '@/core/api/generated/rider/rider';
import { formatDistance, formatPaise } from '@/lib/format';
import { Badge, Button, Card, Icon, IconBadge, radius, Row, spacing, Text, useTheme } from '@/ui';
import { useRinger } from './use-ringer';
import { track } from '@/core/telemetry';

/** Full-screen, ringing delivery request with a hard countdown. */
export function OfferModal({ offer, onResolved }: { offer: RiderOffer; onResolved: (accepted: boolean) => void }) {
  const t = useTheme();
  const qc = useQueryClient();
  const [left, setLeft] = useState(() => secondsUntil(offer.expiresAt));
  const [total] = useState(() => Math.max(1, secondsUntil(offer.expiresAt)));
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const lock = useRef(false);
  const owner = useSession((state) => state.session?.user?.id);
  const stillMine = () => !!owner && owner === useSession.getState().session?.user?.id;
  useRinger(left > 0 && busy === null);

  useEffect(() => {
    const tick = () => {
      const seconds = secondsUntil(offer.expiresAt);
      setLeft(seconds);
      // A response can arrive after the timer reaches zero. Wait for the server.
      if (!seconds && !lock.current) {
        lock.current = true;
        onResolved(false);
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [offer.expiresAt, onResolved]);

  const decide = async (choice: 'accept' | 'reject') => {
    if (lock.current || !stillMine()) return;
    lock.current = true;
    const remaining = secondsUntil(offer.expiresAt);
    if (!remaining) return onResolved(false);
    setBusy(choice);
    const activeKey = getRidersActiveQueryKey();
    const offerKey = getRidersCurrentOfferQueryKey();
    const meKey = getRidersMeQueryKey();
    try {
      if (choice === 'accept') {
        const order = await ridersAccept(offer.offerId, {
          headers: { 'Idempotency-Key': 'accept-' + offer.offerId },
        });
        if (!stillMine()) return;
        await Promise.all([activeKey, offerKey, meKey].map((queryKey) => qc.cancelQueries({ queryKey })));
        if (!stillMine()) return;
        qc.setQueryData(activeKey, { order });
        qc.setQueryData<RiderProfile>(meKey, (profile) => profile && { ...profile, currentOrderId: order.id });
        track('rider_offer_accepted', { seconds_left: remaining });
      } else {
        await ridersReject(offer.offerId, {});
        if (!stillMine()) return;
        await qc.cancelQueries({ queryKey: offerKey });
        if (!stillMine()) return;
        track('rider_offer_declined', { seconds_left: remaining });
      }
      qc.setQueryData(offerKey, { offer: null });
      onResolved(choice === 'accept');
    } catch (e) {
      if (!stillMine()) return;
      const status = isApiError(e) ? e.status : 0;
      track('rider_offer_action_failed', { action: choice, reason: isApiError(e) ? e.code : 'unknown' });
      // A timeout is not a rejection. Reconcile first and permit retry with the same intent.
      void qc.invalidateQueries({ queryKey: activeKey });
      void qc.invalidateQueries({ queryKey: meKey });
      if (canRetryOffer(status, offer.expiresAt)) {
        lock.current = false;
        setBusy(null);
        Alert.alert(choice === 'accept' ? 'Could not accept this request' : 'Decline not confirmed', errorMessage(e));
      } else {
        Alert.alert('Request no longer available', errorMessage(e));
        onResolved(false);
      }
    }
  };

  const urgent = left <= 10;

  return (
    <Modal visible animationType="slide" onRequestClose={() => undefined}>
      <View style={{ flex: 1, backgroundColor: t.surface }}>
        <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
            <View style={[styles.hero, { backgroundColor: t.sky }]}>
              <Row justify="space-between" style={{ flexWrap: 'wrap' }}>
                <Badge label="New delivery request" tone="lime" icon="flash" />
                <View style={[styles.timer, { backgroundColor: urgent ? t.danger : t.ink }]}>
                  <Icon name="timer-outline" size={14} color={t.textInverse} />
                  <Text variant="label" color={t.textInverse}>{left}s</Text>
                </View>
              </Row>
              <View style={{ alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg }}>
                <Text variant="label" color={t.ink} style={{ opacity: 0.7 }}>You earn</Text>
                <Text color={t.ink} style={{ fontSize: 50, fontWeight: '900', letterSpacing: -1.5, lineHeight: 58 }} numberOfLines={1} adjustsFontSizeToFit>{formatPaise(offer.payoutPaise)}</Text>
                <Text variant="caption" color={t.ink} style={{ opacity: 0.7 }}>Estimated payout for this trip</Text>
              </View>
              <View style={[styles.track, { backgroundColor: 'rgba(11,27,38,0.15)' }]}>
                <View style={[styles.fill, { width: `${Math.min(100, Math.round((left / total) * 100))}%`, backgroundColor: urgent ? t.danger : t.ink }]} />
              </View>
            </View>

            <View style={styles.body}>
              <Card style={{ gap: spacing.lg }}>
                <Row gap={spacing.md} style={{ alignItems: 'flex-start' }}>
                  <View style={{ alignItems: 'center', paddingTop: 2 }}>
                    <IconBadge name="restaurant" size={36} />
                    <View style={[styles.route, { borderColor: t.border }]} />
                    <IconBadge name="home" size={36} background={t.limeSoft} color={t.ink} />
                  </View>
                  <View style={{ flex: 1, gap: spacing.xl }}>
                    <View style={{ gap: 2 }}>
                      <Text variant="overline" muted>Pickup · {formatDistance(offer.pickupDistanceM)} away</Text>
                      <Text variant="heading">{offer.restaurantName}</Text>
                      <Text variant="caption" muted>{offer.restaurantAddress}</Text>
                    </View>
                    <View style={{ gap: 2 }}>
                      <Text variant="overline" muted>Drop</Text>
                      <Text variant="subheading">Trip distance {formatDistance(offer.tripDistanceM)}</Text>
                    </View>
                  </View>
                </Row>
              </Card>
              {offer.isCod ? (
                <Row gap={spacing.sm} style={[styles.payment, { backgroundColor: t.sunSoft }]}>
                  <Icon name="cash" size={20} color={t.warningText} />
                  <Text variant="subheading" style={{ flex: 1 }}>Collect {formatPaise(offer.collectPaise)} in cash</Text>
                </Row>
              ) : (
                <Row gap={spacing.sm} style={[styles.payment, { backgroundColor: t.successSoft }]}>
                  <Icon name="checkmark-circle" size={20} color={t.successText} />
                  <Text variant="subheading" color={t.successText} style={{ flex: 1 }}>Prepaid order — no cash to collect</Text>
                </Row>
              )}
            </View>

          </ScrollView>
        </SafeAreaView>
        <SafeAreaView edges={['left', 'right', 'bottom']} style={[styles.footer, { backgroundColor: t.surfaceRaised }]}>
          <Row style={{ flexWrap: 'wrap' }}>
            <Button title="Decline" kind="outline" style={{ flexGrow: 1, flexBasis: 92, borderColor: t.danger }} loading={busy === 'reject'} disabled={busy !== null || left === 0} onPress={() => void decide('reject')} />
            <Button title="Accept order" icon="checkmark-circle" size="lg" style={{ flexGrow: 2, flexBasis: 164 }} loading={busy === 'accept'} disabled={busy !== null || left === 0} onPress={() => void decide('accept')} />
          </Row>
        </SafeAreaView>
      </View>
    </Modal>
  );
}


const styles = StyleSheet.create({
  hero: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  body: { flexGrow: 1, padding: spacing.lg, gap: spacing.md },
  route: { width: 0, flex: 1, minHeight: 36, borderLeftWidth: 2, borderStyle: 'dashed', marginVertical: 4 },
  payment: { borderRadius: radius.md, padding: spacing.lg },
  footer: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
});
