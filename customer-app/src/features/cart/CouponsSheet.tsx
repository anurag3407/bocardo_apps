import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Coupon } from '@/core/api/generated/model';
import { useCouponsList } from '@/core/api/generated/promotions/promotions';
import { formatPaise } from '@/lib/format';
import { Badge, Button, Card, Divider, EmptyState, ErrorState, Icon, IconButton, Input, Loading, radius, Row, spacing, Text, useTheme } from '@/ui';

interface CouponsSheetProps {
  visible: boolean;
  restaurantId: string | null;
  itemTotalPaise: number;
  appliedCode: string | null;
  couponError?: string | null;
  onApply: (code: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

function couponHeadline(c: Coupon): string {
  if (c.discountType === 'flat') return `${formatPaise(c.discountValue)} OFF`;
  return c.maxDiscountPaise ? `${c.discountValue}% OFF up to ${formatPaise(c.maxDiscountPaise)}` : `${c.discountValue}% OFF`;
}

/** Zomato-style offers & coupons modal sheet with 1-tap apply and manual entry. */
export function CouponsSheet({ visible, restaurantId, itemTotalPaise, appliedCode, couponError, onApply, onRemove, onClose }: CouponsSheetProps) {
  const t = useTheme();
  const [input, setInput] = useState(appliedCode ?? '');
  const coupons = useCouponsList({ restaurantId: restaurantId ?? undefined }, { query: { enabled: visible && !!restaurantId } });

  const applyCode = (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    onApply(clean);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onShow={() => setInput(appliedCode ?? '')} onRequestClose={onClose}>
      <SafeAreaView edges={['bottom']} style={{ flex: 1, backgroundColor: t.surface }}>
        <View style={[styles.header, { backgroundColor: t.background, borderBottomColor: t.border }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="title" style={{ fontSize: 20 }}>Offers & coupons</Text>
            <Text variant="caption" muted>Select an offer or enter a promo code</Text>
          </View>
          <IconButton name="close" label="Close coupons" onPress={onClose} size={36} />
        </View>

        <View style={[styles.inputBar, { backgroundColor: t.background, borderBottomColor: t.border }]}>
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Input
                maxLength={30}
                value={input}
                onChangeText={(v) => setInput(v.toUpperCase())}
                placeholder="Enter coupon code"
                accessibilityLabel="Coupon code"
                icon="ticket-outline"
                autoCapitalize="characters"
                returnKeyType="done"
                onSubmitEditing={() => input.trim().length >= 3 && applyCode(input)}
                error={couponError}
              />
            </View>
            <Button title="Apply" kind="secondary" disabled={input.trim().length < 3} onPress={() => applyCode(input)} style={{ minHeight: 52 }} />
          </Row>
        </View>

        {coupons.error ? (
          <ErrorState error={coupons.error} onRetry={() => coupons.refetch()} />
        ) : coupons.isLoading ? (
          <Loading />
        ) : (
          <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
            {!coupons.data?.length ? (
              <EmptyState icon="pricetag-outline" title="No coupons available" message="Enter a promo code above if you have one." />
            ) : (
              coupons.data.map((c) => {
                const isApplied = appliedCode === c.code;
                const shortfall = Math.max(0, c.minOrderPaise - itemTotalPaise);
                const eligible = shortfall === 0;
                return (
                  <Card key={c.id} variant={isApplied ? 'outlined' : 'elevated'} style={[styles.card, isApplied && { borderColor: t.success, backgroundColor: t.successSoft }]}>
                    <Row justify="space-between" gap={spacing.md}>
                      <Row gap={spacing.sm} style={{ flex: 1, flexWrap: 'wrap' }}>
                        <View style={[styles.codeBadge, { backgroundColor: t.brandSoft, borderColor: t.brand }]}>
                          <Text variant="label" color={t.brandText} style={{ fontWeight: '800', letterSpacing: 0.6 }}>{c.code}</Text>
                        </View>
                        {c.firstOrderOnly ? <Badge label="First order" tone="sun" /> : null}
                      </Row>
                      {isApplied ? (
                        <Pressable onPress={() => { onRemove(); onClose(); }} hitSlop={8} accessibilityRole="button">
                          <Text variant="label" color={t.dangerText} style={{ fontWeight: '700' }}>REMOVE</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          disabled={!eligible}
                          onPress={() => applyCode(c.code)}
                          hitSlop={8}
                          accessibilityRole="button"
                          style={{ opacity: eligible ? 1 : 0.4 }}>
                          <Text variant="label" color={t.brandText} style={{ fontWeight: '800' }}>APPLY</Text>
                        </Pressable>
                      )}
                    </Row>
                    <Text variant="heading" style={{ fontSize: 16 }}>{couponHeadline(c)}</Text>
                    {c.description ? <Text variant="caption" muted>{c.description}</Text> : null}
                    <Divider />
                    <Row gap={spacing.xs}>
                      <Icon name={eligible ? 'checkmark-circle' : 'information-circle'} size={14} color={eligible ? t.successText : t.warningText} />
                      <Text variant="caption" style={{ flex: 1 }} color={eligible ? t.successText : t.warningText}>
                        {eligible
                          ? c.minOrderPaise > 0
                            ? `Valid on orders above ${formatPaise(c.minOrderPaise)}`
                            : 'Applicable on this order'
                          : `Add items worth ${formatPaise(shortfall)} more to unlock`}
                      </Text>
                    </Row>
                  </Card>
                );
              })
            )}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, paddingTop: spacing.xl, borderBottomWidth: StyleSheet.hairlineWidth },
  inputBar: { padding: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  card: { gap: spacing.sm },
  codeBadge: { flexShrink: 1, borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 4 },
});
