import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage, isApiError } from '@/core/api/api-error';
import { useAddressesList } from '@/core/api/generated/addresses/addresses';
import type { PriceBreakdown } from '@/core/api/generated/model';
import { getOrdersDetailQueryKey, ordersDetail, ordersPaymentSession, ordersPlace } from '@/core/api/generated/orders/orders';
import { useUsersMe } from '@/core/api/generated/users/users';
import { CheckoutCancelled, CheckoutUncertainError, openCheckout } from '@/core/payments/checkout';
import { queryClient } from '@/core/query/query-client';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';
import { formatPaise } from '@/lib/format';
import { Button, Card, Chip, Divider, EmptyState, Icon, IconBadge, Input, radius, Row, Screen, spacing, Text, useTheme, VegMark } from '@/ui';
import { addressDisplayLabel, AddressPickerSheet } from './AddressPickerSheet';
import { cartSubtotal, useCart } from './cart-store';
import { CouponsSheet } from './CouponsSheet';
import { PaymentMethodSheet } from './PaymentMethodSheet';
import { useQuote } from './use-quote';
import { checkOrderPaidViaWebhook, verifyPaymentWithRetry } from './verify-payment';
import { reportError, track } from '@/core/telemetry';

const TIPS = [0, 2000, 3000, 5000];
const PENDING_SESSION_MAX_AGE_MS = 10 * 60_000;

export function CheckoutScreen() {
  const t = useTheme();
  const cart = useCart();
  const me = useUsersMe();
  const addresses = useAddressesList();
  const delivery = useDeliveryLocation((s) => s.location);
  const setDeliveryLocation = useDeliveryLocation((s) => s.set);

  const deliveryAddressId = delivery?.addressId ?? null;

  const [customerNote, setCustomerNote] = useState('');
  const [chosenMethod, setMethod] = useState<'online' | 'cod'>('online');
  const [placing, setPlacing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [couponsOpen, setCouponsOpen] = useState(false);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [addressesOpen, setAddressesOpen] = useState(false);
  const [confirmed, setConfirmed] = useState<{ orderId: string; shortCode: string; restaurantName: string | null; note?: string } | null>(null);

  const allAddresses = addresses.data ?? [];
  const savedServiceable = allAddresses.filter((a) => a.serviceable);
  // Honour the chosen address even when it is not serviceable: silently
  // switching to another one delivers to the wrong door.
  const requestedAddress = allAddresses.find((a) => a.id === deliveryAddressId) ?? null;
  const selectedAddress =
    requestedAddress ??
    savedServiceable.find((a) => a.isDefault) ??
    savedServiceable[0] ??
    null;
  const addressNotice =
    requestedAddress && !requestedAddress.serviceable
      ? 'This address is outside the delivery area.'
      : deliveryAddressId === null && selectedAddress
        ? 'Using your saved address — tap Change to choose another.'
        : null;
  const addressId = selectedAddress?.id ?? null;

  const quote = useQuote(addressId);
  const method = chosenMethod === 'cod' && quote.data && !quote.data.codAvailable ? 'online' : chosenMethod;
  const idempotency = useRef<{ signature: string; key: string } | null>(null);

  // once per visit to checkout with something in the cart
  const startedTracked = useRef(false);
  useEffect(() => {
    if (startedTracked.current || !cart.lines.length) return;
    startedTracked.current = true;
    track('checkout_started', {
      restaurant_id: cart.restaurantId,
      restaurant_name: cart.restaurantName,
      items: cart.lines.reduce((n, l) => n + l.quantity, 0),
      cart_value: cart.lines.reduce((n, l) => n + l.unitPricePaise * l.quantity, 0) / 100,
      has_coupon: !!cart.couponCode,
    });
  }, [cart.lines, cart.restaurantId, cart.restaurantName, cart.couponCode]);

  useEffect(() => {
    if (!confirmed) return;
    const timer = setTimeout(() => {
      router.replace(`/order/${confirmed.orderId}`);
    }, 1100);
    return () => clearTimeout(timer);
  }, [confirmed]);

  const finishOrder = (orderId: string, shortCode: string, note?: string) => {
    const restaurantName = cart.restaurantName;
    track('checkout_completed', {
      order_id: orderId,
      restaurant_id: cart.restaurantId,
      payment_method: method,
      order_total: quote.data ? quote.data.pricing.totalPaise / 100 : null,
      items: cart.lines.reduce((n, l) => n + l.quantity, 0),
      coupon_code: cart.couponCode,
    });
    cart.clear();
    void queryClient.invalidateQueries({ queryKey: ['/orders'] });
    void queryClient.invalidateQueries({ queryKey: getOrdersDetailQueryKey(orderId) });
    setConfirmed({ orderId, shortCode, restaurantName, note });
  };

  if (confirmed) {
    const orderLabel = confirmed.shortCode ? `order #${confirmed.shortCode}` : 'your order';
    return (
      <Screen edges={['bottom']} contentStyle={styles.confirmWrap}>
        <View style={[styles.confirmBadge, { backgroundColor: t.successSoft }]}>
          <Icon name="checkmark-circle" size={64} color={t.successText} />
        </View>
        <Text variant="title" center>Order placed!</Text>
        <Text muted center>
          {confirmed.note ?? `Sending ${orderLabel} to ${confirmed.restaurantName ?? 'the restaurant'}…`}
        </Text>
        <Button
          title="Track order"
          size="lg"
          onPress={() => router.replace(`/order/${confirmed.orderId}`)}
          style={{ marginTop: spacing.md, minWidth: 200 }}
        />
      </Screen>
    );
  }

  if (!cart.lines.length) {
    return (
      <Screen edges={['bottom']}>
        <EmptyState icon="bag-handle-outline" title="Your cart is empty" message="Add something delicious to get started." action={{ label: 'Browse restaurants', onPress: () => router.replace('/') }} />
      </Screen>
    );
  }

  const cartIssues =
    isApiError(quote.error, 'CART_INVALID')
      ? ((quote.error.details as { issues?: { menuItemId: string; message: string }[] } | undefined)
          ?.issues ?? [])
      : [];
  const issues = Array.isArray(cartIssues) ? cartIssues : [];
  const totalSavingsPaise = quote.data ? quote.data.pricing.discountPaise + quote.data.pricing.deliveryFeeWaivedPaise : 0;

  const completeOnlinePayment = async (orderId: string, shortCode: string, session: Parameters<typeof openCheckout>[0]) => {
    let paid;
    try {
      paid = await openCheckout(session, {
        name: me.data?.fullName,
        phone: me.data?.phone,
        description: `Order #${shortCode}`,
      });
    } catch (err) {
      if (err instanceof CheckoutUncertainError) {
        setVerifying(true);
        try {
          if (await checkOrderPaidViaWebhook(orderId)) {
            finishOrder(orderId, shortCode);
            return;
          }
        } finally {
          setVerifying(false);
        }
      }
      throw err;
    }
    setVerifying(true);
    try {
      const outcome = await verifyPaymentWithRetry(orderId, paid);
      finishOrder(
        orderId,
        shortCode,
        outcome === 'pending_webhook' ? 'Payment received — confirming with the restaurant…' : undefined,
      );
    } finally {
      setVerifying(false);
    }
  };

  const place = async () => {
    if (!addressId) {
      router.push('/addresses/new');
      return;
    }
    const q = quote.data;
    if (!q) return;

    const trimmedNote = customerNote.trim();
    setPaymentNotice(null);
    setPlacing(true);
    track('checkout_payment_attempted', { payment_method: method, order_total: q.pricing.totalPaise / 100, restaurant_id: cart.restaurantId });
    try {
      const existing = cart.pendingOrder;
      const canResumePending =
        method === 'online' &&
        existing &&
        existing.customerNote === trimmedNote &&
        Date.now() - existing.createdAt < PENDING_SESSION_MAX_AGE_MS;

      if (canResumePending) {
        let pendingOrder;
        try {
          // Resume by order, not by quote: relaunching the app mints a fresh
          // quote id, but the PAYMENT_PENDING order and its session still exist.
          pendingOrder = await ordersDetail(existing.orderId);
        } catch {
          // Order gone or unreachable: continue with a normal placement.
          cart.setPendingOrder(null);
        }
        if (pendingOrder) {
          if (['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'].includes(pendingOrder.status)) {
            finishOrder(existing.orderId, existing.shortCode);
            return;
          }
          if (pendingOrder.status === 'PAYMENT_PENDING') {
            let session;
            try {
              session = await ordersPaymentSession(existing.orderId);
            } catch {
              cart.setPendingOrder(null);
            }
            if (session) {
              await completeOnlinePayment(existing.orderId, existing.shortCode, session);
              return;
            }
          } else {
            // Failed/cancelled: drop it and place a fresh order below.
            cart.setPendingOrder(null);
          }
        }
      }

      const sig = `${q.quoteId}|${method}|${trimmedNote}|${existing?.orderId ?? ''}`;
      if (idempotency.current?.signature !== sig) {
        idempotency.current = { signature: sig, key: Crypto.randomUUID() };
      }

      const result = await ordersPlace(
        {
          quoteId: q.quoteId,
          paymentMethod: method,
          customerNote: trimmedNote || undefined,
          replacePendingOrderId: existing?.orderId,
        },
        { headers: { 'Idempotency-Key': idempotency.current.key } },
      );

      if (method === 'cod' || !result.payment) {
        finishOrder(result.order.id, result.order.shortCode);
        return;
      }

      // Keep cart intact until payment is actually verified!
      cart.setPendingOrder({
        orderId: result.order.id,
        shortCode: result.order.shortCode,
        quoteId: q.quoteId,
        customerNote: trimmedNote,
        paymentSession: result.payment,
        createdAt: Date.now(),
      });

      await completeOnlinePayment(result.order.id, result.order.shortCode, result.payment);
    } catch (e) {
      track('checkout_failed', {
        payment_method: method,
        reason: e instanceof CheckoutCancelled ? 'payment_cancelled' : e instanceof CheckoutUncertainError ? 'network_uncertain' : isApiError(e) ? e.code : e instanceof Error ? 'gateway_error' : 'unknown',
      });
      if (e instanceof Error && !(e instanceof CheckoutCancelled) && !(e instanceof CheckoutUncertainError) && !isApiError(e)) {
        reportError(e, { where: 'razorpay_checkout', method });
      }
      if (e instanceof CheckoutCancelled) {
        setPaymentNotice('Payment cancelled — your cart is still safe. Try again or switch payment method.');
      } else if (isApiError(e, 'ORDER_ALREADY_PAID')) {
        const paidOrderId = (e.details as { orderId?: string } | undefined)?.orderId;
        if (paidOrderId) {
          finishOrder(paidOrderId, '');
          return;
        }
        Alert.alert('Order already paid', errorMessage(e));
      } else if (isApiError(e, 'QUOTE_EXPIRED') || isApiError(e, 'QUOTE_ALREADY_USED')) {
        await quote.refetch();
        Alert.alert('Prices updated', 'Please review your order and tap Pay again.');
      } else if (isApiError(e, 'PAYMENT_SIGNATURE_INVALID')) {
        Alert.alert('Payment verification failed', errorMessage(e));
      } else if (e instanceof Error && !isApiError(e)) {
        // Gateway error from Razorpay SDK
        setPaymentNotice(`${e.message}. You can retry or switch to Cash on Delivery.`);
      } else {
        Alert.alert("Couldn't place order", errorMessage(e));
      }
    } finally {
      setPlacing(false);
    }
  };

  const total = quote.data?.pricing.totalPaise;
  const ctaDisabled = addressId ? !quote.data || quote.isFetching || !!quote.error : false;
  const ctaTitle = !addressId
    ? 'Add delivery address'
    : method === 'cod'
      ? `Place Order${total !== undefined ? ` · ${formatPaise(total)}` : ''}`
      : `Pay${total !== undefined ? ` ${formatPaise(total)}` : ''}`;

  return (
    <Screen
      scroll
      tone="surface"
      edges={['bottom']}
      contentStyle={{ gap: spacing.md }}
      footer={
        <View style={{ gap: spacing.sm }}>
          {totalSavingsPaise > 0 ? (
            <Row gap={spacing.xs} justify="center" style={[styles.footerSavings, { backgroundColor: t.successSoft }]}>
              <Icon name="sparkles" size={14} color={t.successText} />
              <Text variant="caption" color={t.successText} style={{ fontWeight: '700' }}>
                You save {formatPaise(totalSavingsPaise)} on this order
              </Text>
            </Row>
          ) : null}
          <Row gap={spacing.md}>
            <Pressable
              onPress={() => setPaymentsOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Change payment method"
              style={({ pressed }) => [styles.paySelector, { borderColor: t.border, backgroundColor: t.surface, opacity: pressed ? 0.75 : 1 }]}>
              <Row gap={6}>
                <Icon name={method === 'cod' ? 'cash' : 'card'} size={15} color={t.brandText} />
                <Text variant="caption" muted style={{ fontWeight: '700' }}>PAY USING</Text>
                <Icon name="chevron-up" size={13} color={t.textMuted} />
              </Row>
              <Text variant="label" numberOfLines={1} style={{ fontWeight: '800' }}>
                {method === 'cod' ? 'Cash on Delivery' : 'Razorpay UPI/Card'}
              </Text>
            </Pressable>
            <Button
              size="lg"
              title={ctaTitle}
              icon={!addressId ? 'location' : method === 'cod' ? 'checkmark-circle' : 'lock-closed'}
              disabled={ctaDisabled}
              loading={placing}
              onPress={place}
              style={{ flex: 1 }}
            />
          </Row>
        </View>
      }>

      {/* ── Top Delivery Address Bar ───────────────────────────── */}
      <Card style={{ gap: spacing.sm }}>
        <Row gap={spacing.md}>
          <IconBadge name={selectedAddress?.label === 'work' ? 'briefcase' : 'location'} size={40} shape="square" />
          {selectedAddress ? (
            <View style={{ flex: 1, gap: 2 }}>
              <Row gap={spacing.xs}>
                <Text variant="subheading">Delivering to {addressDisplayLabel(selectedAddress)}</Text>
                {quote.data ? <Text variant="caption" color={t.successText} style={{ fontWeight: '700' }}>· {quote.data.etaMinutes} min</Text> : null}
              </Row>
              <Text variant="caption" muted numberOfLines={1}>
                {[selectedAddress.line1, selectedAddress.line2, selectedAddress.landmark].filter(Boolean).join(', ')}
              </Text>
              {addressNotice ? (
                <Text variant="caption" color={t.dangerText}>{addressNotice}</Text>
              ) : null}
            </View>
          ) : (
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="subheading">Add a delivery address</Text>
              <Text variant="caption" muted>Required to calculate delivery fee & ETA</Text>
            </View>
          )}
          <Button
            title={selectedAddress ? 'Change' : 'Add'}
            kind="secondary"
            size="sm"
            onPress={() => (allAddresses.length ? setAddressesOpen(true) : router.push('/addresses/new'))}
          />
        </Row>
      </Card>

      {paymentNotice ? (
        <Card variant="outlined" style={{ backgroundColor: t.warningSoft, borderColor: t.warning, gap: spacing.sm }}>
          <Row gap={spacing.sm} style={{ alignItems: 'flex-start' }}>
            <Icon name="alert-circle" size={18} color={t.warningText} />
            <Text variant="caption" color={t.text} style={{ flex: 1 }}>{paymentNotice}</Text>
            <Pressable onPress={() => setPaymentNotice(null)} hitSlop={8} accessibilityLabel="Dismiss notice">
              <Icon name="close" size={16} color={t.textMuted} />
            </Pressable>
          </Row>
          {method === 'online' && quote.data?.codAvailable ? (
            <Pressable onPress={() => { setMethod('cod'); setPaymentNotice(null); }} hitSlop={6}>
              <Text variant="label" color={t.brandText}>Switch to Cash on Delivery →</Text>
            </Pressable>
          ) : null}
        </Card>
      ) : null}

      {/* ── Cart Items ─────────────────────────────────────────── */}
      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.md}>
          <IconBadge name="restaurant" size={40} shape="square" />
          <View style={{ flex: 1 }}>
            <Text variant="heading" numberOfLines={1}>{cart.restaurantName}</Text>
            {quote.data ? <Text variant="caption" muted>Delivery in ~{quote.data.etaMinutes} min</Text> : null}
          </View>
        </Row>
        <Divider />
        {cart.lines.map((l) => (
          <Row key={l.key} gap={spacing.md} style={{ alignItems: 'flex-start' }}>
            <View style={{ paddingTop: 3 }}><VegMark veg={l.isVeg} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="subheading">{l.name}</Text>
              {l.variantName || l.addonNames.length ? <Text variant="caption" muted>{[l.variantName, ...l.addonNames].filter(Boolean).join(', ')}</Text> : null}
              <Text variant="label" muted>{formatPaise(l.unitPricePaise)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: spacing.xs }}>
              <Stepper value={l.quantity} onChange={(n) => cart.setQuantity(l.key, n)} />
              <Text variant="label">{formatPaise(l.unitPricePaise * l.quantity)}</Text>
            </View>
          </Row>
        ))}
        <Divider />
        <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button">
          <Row gap={spacing.xs}>
            <Icon name="add-circle" size={18} color={t.brandText} />
            <Text variant="label" color={t.brandText}>Add more items</Text>
          </Row>
        </Pressable>
      </Card>

      {issues.length ? (
        <Card variant="outlined" style={{ backgroundColor: t.dangerSoft, borderColor: t.danger, gap: spacing.sm }}>
          {issues.map((i, idx) => (
            <Row key={idx} gap={spacing.sm}>
              <Icon name="alert-circle" size={16} color={t.dangerText} />
              <Text color={t.dangerText} style={{ flex: 1 }}>{i.message}</Text>
            </Row>
          ))}
          <Button title="Remove unavailable items" kind="danger" size="sm" onPress={() => cart.removeItems(issues.map((i) => i.menuItemId))} />
        </Card>
      ) : null}
      {quote.error && !issues.length ? (
        <Card variant="outlined" style={{ backgroundColor: t.dangerSoft, borderColor: t.danger }}>
          <Row gap={spacing.sm}>
            <Icon name="alert-circle" size={16} color={t.dangerText} />
            <Text color={t.dangerText} style={{ flex: 1 }}>{errorMessage(quote.error)}</Text>
          </Row>
        </Card>
      ) : null}
      {quote.data?.warnings.map((w, i) => (
        <Row key={i} gap={spacing.sm} style={[styles.warning, { backgroundColor: t.warningSoft }]}>
          <Icon name="trending-up" size={16} color={t.warningText} />
          <Text variant="caption" color={t.text} style={{ flex: 1 }}>{w.message}: {formatPaise(w.previousPaise)} → {formatPaise(w.currentPaise)}</Text>
        </Row>
      ))}

      {/* ── Offers & Coupons ───────────────────────────────────── */}
      <Card style={{ gap: spacing.sm }}>
        <Pressable onPress={() => setCouponsOpen(true)} accessibilityRole="button" style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
          <Row justify="space-between" gap={spacing.md}>
            <Row gap={spacing.sm} style={{ flex: 1 }}>
              <IconBadge name="pricetag" size={36} shape="square" background={t.brandSoft} color={t.brandText} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading">
                  {cart.couponCode ? `${cart.couponCode} applied` : 'Apply coupon'}
                </Text>
                <Text variant="caption" color={quote.data?.couponError ? t.dangerText : cart.couponCode && quote.data?.pricing.discountPaise ? t.successText : t.textMuted}>
                  {quote.data?.couponError?.message
                    ?? (cart.couponCode && quote.data?.pricing.discountPaise
                      ? `You save ${formatPaise(quote.data.pricing.discountPaise)} with this code`
                      : 'View available offers & promo codes')}
                </Text>
              </View>
            </Row>
            {cart.couponCode ? (
              <Pressable onPress={() => cart.setCoupon(null)} hitSlop={10} accessibilityRole="button">
                <Text variant="label" color={t.dangerText}>Remove</Text>
              </Pressable>
            ) : (
              <Icon name="chevron-forward" size={18} color={t.textMuted} />
            )}
          </Row>
        </Pressable>
      </Card>

      {/* ── Tip Delivery Partner ───────────────────────────────── */}
      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.sm}>
          <Icon name="heart" size={18} color={t.dangerText} />
          <View style={{ flex: 1 }}>
            <Text variant="heading">Tip your delivery partner</Text>
            <Text variant="caption" muted>100% of the tip goes to them</Text>
          </View>
        </Row>
        <Row>
          {TIPS.map((tip) => (
            <Chip key={tip} label={tip ? formatPaise(tip) : 'No tip'} icon={tip ? 'cash-outline' : undefined} active={cart.tipPaise === tip} onPress={() => cart.setTip(tip)} />
          ))}
        </Row>
      </Card>

      {/* ── Cooking & Delivery Instructions ────────────────────── */}
      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.sm}>
          <Icon name="create" size={18} color={t.brandText} />
          <Text variant="heading">Cooking & delivery instructions</Text>
        </Row>
        <Input value={customerNote} onChangeText={setCustomerNote} placeholder="e.g. Less spicy, leave at door, gate code 4B" accessibilityLabel="Cooking and delivery instructions" maxLength={300} multiline />
      </Card>

      {quote.data ? <BillCard pricing={quote.data.pricing} /> : null}

      <Row gap={spacing.sm} justify="center">
        <Icon name="shield-checkmark" size={14} color={t.textSubtle} />
        <Text variant="caption" subtle>Safe and secure payments</Text>
      </Row>

      <CouponsSheet
        visible={couponsOpen}
        restaurantId={cart.restaurantId}
        itemTotalPaise={quote.data?.pricing.itemTotalPaise ?? cartSubtotal(cart.lines)}
        appliedCode={cart.couponCode}
        couponError={quote.data?.couponError?.message}
        onApply={(code) => cart.setCoupon(code)}
        onRemove={() => cart.setCoupon(null)}
        onClose={() => setCouponsOpen(false)}
      />

      <PaymentMethodSheet
        visible={paymentsOpen}
        selected={method}
        codAvailable={quote.data?.codAvailable ?? (total === undefined || total <= 70_000)}
        totalPaise={total}
        onSelect={(m) => setMethod(m)}
        onClose={() => setPaymentsOpen(false)}
      />

      <AddressPickerSheet
        visible={addressesOpen}
        addresses={allAddresses}
        selectedId={addressId}
        onSelect={(a) => {
          setDeliveryLocation({ addressId: a.id, label: addressDisplayLabel(a), lat: a.lat, lng: a.lng });
        }}
        onAddNew={() => router.push('/addresses/new')}
        onClose={() => setAddressesOpen(false)}
      />

      <Modal visible={verifying} transparent animationType="fade">
        <View style={[styles.verifyingBackdrop, { backgroundColor: t.overlay }]}>
          <Card style={styles.verifyingCard}>
            <ActivityIndicator size="large" color={t.brand} />
            <Text variant="heading" center>Confirming your payment…</Text>
            <Text variant="caption" muted center>Please wait while we place your order</Text>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}

function BillCard({ pricing: p }: { pricing: PriceBreakdown }) {
  const t = useTheme();
  const line = (label: string, paise: number, opts: { negative?: boolean; hideZero?: boolean } = {}) =>
    opts.hideZero && !paise ? null : (
      <Row justify="space-between" key={label}>
        <Text muted>{label}</Text>
        <Text color={opts.negative ? t.successText : undefined}>{opts.negative ? '−' : ''}{formatPaise(paise)}</Text>
      </Row>
    );
  return (
    <Card style={{ gap: spacing.sm }}>
      <Row gap={spacing.sm} style={{ marginBottom: spacing.xs }}>
        <Icon name="receipt" size={18} color={t.brandText} />
        <Text variant="heading">Bill details</Text>
      </Row>
      {line('Item total', p.itemTotalPaise)}
      {line('Packaging', p.packagingFeePaise, { hideZero: true })}
      {p.deliveryFeeWaivedPaise ? (
        <Row justify="space-between">
          <Text muted>Delivery fee</Text>
          <Row gap={6}>
            <Text subtle style={{ textDecorationLine: 'line-through' }}>{formatPaise(p.deliveryFeeWaivedPaise)}</Text>
            <Text color={t.successText} style={{ fontWeight: '700' }}>FREE</Text>
          </Row>
        </Row>
      ) : (
        line(`Delivery fee${p.surgeMultiplier > 1 ? ' (high demand)' : ''}`, p.deliveryFeePaise)
      )}
      {line('Rain surcharge', p.rainSurchargePaise, { hideZero: true })}
      {line('Platform fee', p.platformFeePaise)}
      {line('Taxes', p.taxPaise)}
      {line('Delivery tip', p.tipPaise, { hideZero: true })}
      {line(`Discount${p.couponCode ? ` (${p.couponCode})` : ''}`, p.discountPaise, { negative: true, hideZero: true })}
      <View style={[styles.dashed, { borderColor: t.border }]} />
      <Row justify="space-between">
        <Text variant="heading">To pay</Text>
        <Text variant="heading">{formatPaise(p.totalPaise)}</Text>
      </Row>
    </Card>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const t = useTheme();
  return (
    <View style={[styles.stepper, { borderColor: t.border, backgroundColor: t.surfaceRaised }]}>
      <Pressable onPress={() => onChange(value - 1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Decrease quantity">
        <Icon name={value === 1 ? 'trash-outline' : 'remove'} size={16} color={t.brandText} />
      </Pressable>
      <Text variant="subheading" color={t.brandText} style={{ fontWeight: '800', minWidth: 14, textAlign: 'center' }} accessibilityLabel={`Quantity ${value}`}>{value}</Text>
      <Pressable onPress={() => onChange(value + 1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Increase quantity">
        <Icon name="add" size={16} color={t.brandText} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  warning: { borderRadius: radius.md, padding: spacing.md },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed', marginVertical: spacing.xs },
  paySelector: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2, justifyContent: 'center', maxWidth: 148, gap: 1 },
  footerSavings: { borderRadius: radius.sm, paddingVertical: 5, paddingHorizontal: spacing.sm },
  confirmWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  confirmBadge: { width: 108, height: 108, borderRadius: 54, alignItems: 'center', justifyContent: 'center' },
  verifyingBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  verifyingCard: { width: '100%', maxWidth: 320, alignItems: 'center', gap: spacing.md, padding: spacing.xl },
});
