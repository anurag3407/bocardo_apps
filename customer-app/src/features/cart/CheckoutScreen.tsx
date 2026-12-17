import * as Crypto from 'expo-crypto';
import { router, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { errorMessage, isApiError } from '@/core/api/api-error';
import { useAddressesList } from '@/core/api/generated/addresses/addresses';
import type { PriceBreakdown } from '@/core/api/generated/model';
import { getOrdersDetailQueryKey, ordersDetail, ordersPaymentSession, ordersPlace } from '@/core/api/generated/orders/orders';
import { useUsersMe } from '@/core/api/generated/users/users';
import { CheckoutCancelled, CheckoutUncertainError, openCheckout } from '@/core/payments/checkout';
import { queryClient } from '@/core/query/query-client';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';
import { formatPaise } from '@/lib/format';
import { Art, Button, Card, Chip, Divider, EmptyState, ErrorState, Icon, IconBadge, Input, Quantity, radius, Row, Screen, spacing, Text, useTheme, VegMark } from '@/ui';
import { addressDisplayLabel, AddressPickerSheet } from './AddressPickerSheet';
import { cartSubtotal, useCart } from './cart-store';
import { basketKey, buildQuoteRequest, canIncrease, canResume, isPlaced, paymentIdentity, quoteMatches } from './checkout-policy';
import { CouponsSheet } from './CouponsSheet';
import { PaymentMethodSheet } from './PaymentMethodSheet';
import { useQuote } from './use-quote';
import { checkOrderPaidViaWebhook, verifyPaymentWithRetry } from './verify-payment';
import { reportError, track } from '@/core/telemetry';

const TIPS = [0, 2000, 3000, 5000];

export function CheckoutScreen() {
  const t = useTheme();
  const cart = useCart();
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 390;
  const inFlight = useRef(false);
  const [tracking, setTracking] = useState<string | null>(null);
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

  usePreventRemove(placing);
  useEffect(() => {
    if (!placing && tracking) router.replace(`/order/${tracking}`);
  }, [placing, tracking]);

  const allAddresses = addresses.data ?? [];
  const savedServiceable = allAddresses.filter((a) => a.serviceable);
  // Honour the chosen address even when it is not serviceable: silently
  // switching to another one delivers to the wrong door.
  const requestedAddress = allAddresses.find((a) => a.id === deliveryAddressId) ?? null;
  const selectedAddress = deliveryAddressId ? requestedAddress : savedServiceable.find((a) => a.isDefault) ?? savedServiceable[0] ?? null;
  const addressNotice = requestedAddress && !requestedAddress.serviceable
    ? 'This address is outside the delivery area.'
    : !deliveryAddressId && selectedAddress
      ? 'Using your saved address. Check it before ordering.'
      : null;
  const addressId = selectedAddress?.serviceable ? selectedAddress.id : null;
  const chooseAddress = () => allAddresses.some((a) => a.serviceable) ? setAddressesOpen(true) : router.push('/addresses/new');
  const quote = useQuote(addressId);
  const awaitingOrder = cart.pendingOrder && cart.awaitingIds.includes(cart.pendingOrder.orderId) ? cart.pendingOrder.orderId : null;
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
    const latest = useCart.getState();
    if (latest.pendingOrder?.orderId === orderId) latest.settlePayment(orderId, true);
    else if (basketKey(latest) === basketKey(cart)) latest.clearBasket();
    void queryClient.invalidateQueries({ queryKey: ['/orders'] });
    void queryClient.invalidateQueries({ queryKey: getOrdersDetailQueryKey(orderId) });
    setConfirmed({ orderId, shortCode, restaurantName, note });
  };

  if (confirmed) {
    const orderLabel = confirmed.shortCode ? `order #${confirmed.shortCode}` : 'your order';
    return (
      <Screen edges={['bottom']} contentStyle={styles.confirmWrap}>
        <View style={[styles.confirmBadge, { backgroundColor: t.successSoft }]}>
          <Art name="done" size={82} motion="pop" />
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

  if (tracking) return <Screen edges={['bottom']}><Text center>Checking order status…</Text></Screen>;

  if (!cart.lines.length) {
    return (
      <Screen edges={['bottom']}>
        <EmptyState icon="bag-handle-outline" title="Your cart is empty" message="Add something delicious to get started." action={{ label: 'Browse restaurants', onPress: () => router.replace('/') }} />
      </Screen>
    );
  }

  if (addresses.error && !addresses.data) return <ErrorState error={addresses.error} onRetry={() => addresses.refetch()} />;

  const cartIssues =
    isApiError(quote.error, 'CART_INVALID')
      ? ((quote.error.details as { issues?: { menuItemId: string; lineIndex: number; code: string; message: string }[] } | undefined)
          ?.issues ?? [])
      : [];
  const issues = Array.isArray(cartIssues) ? cartIssues : [];
  const unavailable = issues.filter((i) => i.code !== 'QUANTITY_LIMIT' && cart.lines[i.lineIndex]?.menuItemId === i.menuItemId);
  const totalSavingsPaise = quote.data ? quote.data.pricing.discountPaise + quote.data.pricing.deliveryFeeWaivedPaise : 0;

  const goToOrder = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['/orders'] });
    void queryClient.invalidateQueries({ queryKey: getOrdersDetailQueryKey(id) });
    setTracking(id);
  };

  const completeOnlinePayment = async (orderId: string, shortCode: string, session: Parameters<typeof openCheckout>[0]) => {
    if (session.amountPaise !== quote.data?.pricing.totalPaise || session.currency !== 'INR') {
      setPaymentNotice('The payment amount changed. Review the order in Orders before continuing.');
      return;
    }
    // Persist the uncertainty before leaving the app for UPI. A killed process must not invite a second payment.
    cart.markAwaiting(orderId);
    let paid;
    try {
      paid = await openCheckout(session, {
        name: me.data?.fullName,
        phone: me.data?.phone,
        description: `Order #${shortCode}`,
      });
    } catch (err) {
      if (!(err instanceof CheckoutUncertainError)) {
        cart.unmarkAwaiting(orderId);
        throw err;
      }
      setVerifying(true);
      if (await checkOrderPaidViaWebhook(orderId)) finishOrder(orderId, shortCode);
      else goToOrder(orderId);
      return;
    }
    setVerifying(true);
    const outcome = await verifyPaymentWithRetry(orderId, paid);
    if (outcome === 'pending_webhook') goToOrder(orderId);
    else finishOrder(orderId, shortCode);
  };

  const place = async () => {
    if (inFlight.current || placing || tracking) return;
    if (awaitingOrder) return goToOrder(awaitingOrder);
    if (!addressId) return chooseAddress();
    const q = quote.data;
    if (!q || !quote.request || quote.isFetching || quote.error || q.couponError || addresses.isFetching || addresses.error) return;
    const current = useCart.getState();
    if (useDeliveryLocation.getState().location?.addressId !== delivery?.addressId
        || !quoteMatches(buildQuoteRequest(current, addressId), quote.request)) return;
    if (!Number.isFinite(Date.parse(q.expiresAt)) || Date.parse(q.expiresAt) <= Date.now()) {
      void quote.refetch();
      setPaymentNotice('Refreshing prices. Please check the new total before ordering.');
      return;
    }

    const trimmedNote = customerNote.trim();
    inFlight.current = true;
    setPaymentNotice(null);
    setPlacing(true);
    track('checkout_payment_attempted', { payment_method: method, order_total: q.pricing.totalPaise / 100, restaurant_id: cart.restaurantId });
    try {
      const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, paymentIdentity(q, quote.request, trimmedNote));
      const existing = current.pendingOrder;
      if (existing && canResume(existing, fingerprint, method)) {
        // Never place a second order on a transient status lookup failure.
        const pending = await ordersDetail(existing.orderId);
        if (isPlaced(pending.status)) {
          finishOrder(existing.orderId, existing.shortCode);
          return;
        }
        if (pending.status === 'PAYMENT_PENDING') {
          const session = await ordersPaymentSession(existing.orderId);
          await completeOnlinePayment(existing.orderId, existing.shortCode, session);
          return;
        }
        if (pending.status !== 'CANCELLED' && pending.status !== 'PAYMENT_FAILED') {
          cart.settlePayment(existing.orderId, false);
          goToOrder(existing.orderId);
          return;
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

      if (isPlaced(result.order.status)) {
        finishOrder(result.order.id, result.order.shortCode);
        return;
      }

      if (result.order.status !== 'PAYMENT_PENDING' || !result.payment || method !== 'online') {
        goToOrder(result.order.id);
        return;
      }
      // Preserve the cart until an authoritative API response confirms payment.
      cart.setPendingOrder({
        orderId: result.order.id,
        shortCode: result.order.shortCode,
        quoteId: q.quoteId,
        fingerprint,
        basket: basketKey(cart),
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
          // It may be the pre-edit order. Keep the new cart, and open the actual status instead.
          cart.settlePayment(paidOrderId, true);
          goToOrder(paidOrderId);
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
        setPaymentNotice('Payment could not be completed. Check Orders before trying again.');
      } else {
        Alert.alert("Couldn't place order", errorMessage(e));
      }
    } finally {
      inFlight.current = false;
      setVerifying(false);
      setPlacing(false);
    }
  };

  const total = quote.data?.pricing.totalPaise;
  const ctaDisabled = !awaitingOrder && (addresses.isFetching || !!addresses.error || (!!addressId && (!quote.data || quote.isFetching || !!quote.error || !!quote.data.couponError)));
  const ctaTitle = awaitingOrder ? 'Check payment status'
    : addresses.isFetching ? 'Checking address…'
    : !addressId ? 'Choose delivery address'
    : quote.isFetching ? 'Updating total…'
    : quote.data?.couponError ? 'Review coupon'
    : method === 'cod' ? 'Place order' : 'Pay online';

  return (
    <Screen
      scroll
      busy={placing}
      tone="surface"
      edges={['bottom']}
      contentStyle={{ gap: spacing.md }}
      footer={
        <View style={{ gap: spacing.sm }}>
          {awaitingOrder ? (
            <Text variant="label" center color={t.warningText}>Payment is being checked. Do not pay again.</Text>
          ) : null}
          <Button
            size="lg"
            title={ctaTitle}
            icon={awaitingOrder ? 'time' : !addressId ? 'location' : method === 'cod' ? 'checkmark-circle' : 'lock-closed'}
            trailing={total !== undefined && !awaitingOrder && !ctaDisabled ? formatPaise(total) : undefined}
            disabled={ctaDisabled}
            loading={placing}
            onPress={place}
          />
        </View>
      }>

      {/* ── Top Delivery Address Bar ───────────────────────────── */}
      {addresses.error ? <Button title="Retry loading addresses" kind="secondary" onPress={() => addresses.refetch()} /> : null}
      <Card style={{ gap: spacing.sm }}>
        <Row gap={spacing.md} style={{ flexWrap: 'wrap' }}>
          <IconBadge name={selectedAddress?.label === 'work' ? 'briefcase' : 'location'} size={40} shape="square" />
          {selectedAddress ? (
            <View style={{ flex: 1, gap: 2 }}>
              <Row gap={spacing.xs} style={{ flexWrap: 'wrap' }}>
                <Text variant="subheading" style={{ flexShrink: 1 }}>Delivering to {addressDisplayLabel(selectedAddress)}</Text>
                {quote.data ? <Text variant="caption" color={t.successText} style={{ fontWeight: '700' }}>· {quote.data.etaMinutes} min</Text> : null}
              </Row>
              <Text variant="caption" muted numberOfLines={3}>
                {[selectedAddress.line1, selectedAddress.line2, selectedAddress.landmark].filter(Boolean).join(', ')}
              </Text>
              {addressNotice ? (
                <Text variant="caption" color={t.dangerText}>{addressNotice}</Text>
              ) : null}
            </View>
          ) : (
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="subheading">{addresses.isFetching ? 'Checking your address…' : deliveryAddressId ? 'Choose another address' : 'Add a delivery address'}</Text>
              <Text variant="caption" muted>Required to calculate delivery fee & ETA</Text>
            </View>
          )}
          <Button
            title={selectedAddress ? 'Change' : 'Add'}
            kind="secondary"
            size="sm"
            disabled={addresses.isFetching}
            onPress={chooseAddress}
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
          <Art name="bag" size={46} motion="pop" />
          <View style={{ flex: 1 }}>
            <Text variant="heading" numberOfLines={1}>{cart.restaurantName}</Text>
            {quote.data ? <Text variant="caption" muted>Delivery in ~{quote.data.etaMinutes} min</Text> : null}
          </View>
        </Row>
        <Divider />
        {cart.lines.map((l, index) => (
          <Row key={l.key} gap={spacing.sm} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <View style={{ paddingTop: 3 }}><VegMark veg={quote.data?.lines[index]?.isVeg ?? l.isVeg} /></View>
            <View style={{ flex: 1, gap: 2, minWidth: 120 }}>
              <Text variant="subheading">{l.name}</Text>
              {l.variantName || l.addonNames.length ? <Text variant="caption" muted>{[l.variantName, ...l.addonNames].filter(Boolean).join(', ')}</Text> : null}
              <Text variant="label" muted>{formatPaise(quote.data?.lines[index]?.unitPricePaise ?? l.unitPricePaise)}</Text>
            </View>
            <View style={{ alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, ...(compact ? { flexDirection: 'row', width: '100%' } : {}) }}>
              <Quantity label={l.name} value={l.quantity} disablePlus={!canIncrease(cart.lines, l)}
                onMinus={() => cart.setQuantity(l.key, l.quantity - 1)} onPlus={() => cart.setQuantity(l.key, l.quantity + 1)} />
              <Text variant="subheading">{formatPaise(quote.data?.lines[index]?.lineTotalPaise ?? l.unitPricePaise * l.quantity)}</Text>
            </View>
          </Row>
        ))}
        <Divider />
        <Pressable onPress={() => cart.restaurantId ? router.navigate(`/restaurant/${cart.restaurantId}`) : router.navigate('/')} hitSlop={8} accessibilityRole="button">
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
          {unavailable.length ? (
            <Button title="Remove unavailable items" kind="danger" size="sm" onPress={() => {
              for (const issue of unavailable) cart.setQuantity(cart.lines[issue.lineIndex]!.key, 0);
            }} />
          ) : null}
        </Card>
      ) : null}
      {quote.error && !issues.length ? (
        <Card variant="outlined" style={{ backgroundColor: t.dangerSoft, borderColor: t.danger }}>
          <Row gap={spacing.sm}>
            <Icon name="alert-circle" size={16} color={t.dangerText} />
            <Text color={t.dangerText} style={{ flex: 1 }}>{errorMessage(quote.error)}</Text>
          </Row>
          <Button kind="ghost" title="Refresh prices" onPress={() => quote.refetch()} />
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
                  {cart.couponCode ? (quote.data?.pricing.couponCode === cart.couponCode ? `${cart.couponCode} applied` : cart.couponCode) : 'Apply coupon'}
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
              <Pressable onPress={(event) => { event.stopPropagation(); cart.setCoupon(null); }} hitSlop={10} accessibilityRole="button">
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
        <Row style={{ flexWrap: 'wrap' }}>
          {TIPS.map((tip) => (
            <Chip key={tip} label={tip ? formatPaise(tip) : 'No tip'} icon={tip ? 'cash-outline' : undefined} active={cart.tipPaise === tip} onPress={() => cart.setTip(tip)} />
          ))}
        </Row>
      </Card>

      {/* ── Cooking & Delivery Instructions ────────────────────── */}
      <Card style={{ gap: spacing.md }}>
        <Row gap={spacing.sm}>
          <Icon name="create" size={18} color={t.brandText} />
          <Text variant="heading" style={{ flex: 1 }}>Cooking & delivery instructions</Text>
        </Row>
        <Input value={customerNote} onChangeText={setCustomerNote} placeholder="e.g. Less spicy, leave at door, gate code 4B" accessibilityLabel="Cooking and delivery instructions" maxLength={300} multiline />
      </Card>

      {totalSavingsPaise > 0 ? (
        <Row gap={spacing.xs} justify="center" style={[styles.footerSavings, { backgroundColor: t.successSoft }]}>
          <Icon name="sparkles" size={15} color={t.successText} />
          <Text variant="label" color={t.successText} style={{ flexShrink: 1 }}>You save {formatPaise(totalSavingsPaise)} on this order</Text>
        </Row>
      ) : null}
      {quote.data ? <BillCard pricing={quote.data.pricing} /> : null}
      {addressId ? (
        <Card onPress={() => setPaymentsOpen(true)} accessibilityLabel={'Change payment method. ' + (method === 'cod' ? 'Cash on delivery' : 'Online via Razorpay')}>
          <Row gap={spacing.md}>
            <IconBadge name={method === 'cod' ? 'cash' : 'card'} size={40} shape="square" />
            <View style={{ flex: 1 }}>
              <Text variant="caption" muted>Payment method</Text>
              <Text variant="subheading">{method === 'cod' ? 'Cash on delivery' : 'UPI or card via Razorpay'}</Text>
            </View>
            <Text variant="label" color={t.brandText}>Change</Text>
          </Row>
        </Card>
      ) : null}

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
        codAvailable={quote.data?.codAvailable ?? false}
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
        <Text muted style={{ flex: 1 }}>{label}</Text>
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

const styles = StyleSheet.create({
  warning: { borderRadius: radius.md, padding: spacing.md },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed', marginVertical: spacing.xs },
  footerSavings: { borderRadius: radius.sm, paddingVertical: 5, paddingHorizontal: spacing.sm },
  confirmWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  confirmBadge: { width: 108, height: 108, borderRadius: 54, alignItems: 'center', justifyContent: 'center' },
  verifyingBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  verifyingCard: { width: '100%', maxWidth: 320, alignItems: 'center', gap: spacing.md, padding: spacing.xl },
});
