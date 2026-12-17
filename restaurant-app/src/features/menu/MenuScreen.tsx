import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useSession } from '@/core/auth/session-store';
import { Alert, SectionList, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getPartnerMenuQueryKey, partnerCreateCategory, partnerSetStock, usePartnerMenu } from '@/core/api/generated/partner/partner';
import type { PartnerMenuDto, SetStockDtoType } from '@/core/api/generated/model';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { formatPaise } from '@/lib/format';
import { Badge, Button, Card, ErrorState, Icon, Input, Loading, radius, Row, Screen, ScreenTitle, spacing, Text, Toggle, toneColors, useTheme, VegMark, type IconName, type Tone } from '@/ui';
import { track } from '@/core/telemetry';

/** Fast stock toggles during service, plus entry points to edit the menu. */
export function MenuScreen() {
  const t = useTheme();
  const qc = useQueryClient();
  const outlet = useCurrentRestaurant();
  const { current } = outlet;
  const rid = current?.id ?? '';
  const owner = useSession((state) => state.session?.user.id);
  const menu = usePartnerMenu(rid, { query: { enabled: !!rid } });
  const [draft, setDraft] = useState({ rid, name: '' });
  const newCategory = draft.rid === rid ? draft.name : '';
  const changing = useRef(false);
  const [saving, setSaving] = useState(false);
  const canEdit = current?.status === 'active' && current.memberRole !== 'staff';

  if (outlet.isLoading || menu.isLoading) return <Loading label="Loading dishes…" />;
  if (!current) return <ErrorState error={outlet.error ?? new Error('Select an outlet to see the menu.')} onRetry={() => void outlet.refetch()} />;
  if (menu.error || !menu.data) return <ErrorState error={menu.error} onRetry={() => menu.refetch()} />;

  // Each write returns a whole menu snapshot: overlapping responses can otherwise roll back a newer toggle.
  const update = async (submit: () => Promise<PartnerMenuDto>, onSuccess: () => void) => {
    if (changing.current || current.status !== 'active') return;
    changing.current = true;
    setSaving(true);
    const queryKey = getPartnerMenuQueryKey(rid);
    try {
      const updated = await submit();
      if (owner !== useSession.getState().session?.user.id) return;
      await qc.cancelQueries({ queryKey });
      if (owner !== useSession.getState().session?.user.id) return;
      qc.setQueryData(queryKey, updated);
      onSuccess();
    } catch (e) {
      if (owner === useSession.getState().session?.user.id) {
        Alert.alert('Could not update the menu', errorMessage(e));
        void qc.invalidateQueries({ queryKey });
      }
    } finally {
      changing.current = false;
      setSaving(false);
    }
  };

  const setStock = (type: SetStockDtoType, id: string, inStock: boolean) =>
    update(() => partnerSetStock(rid, { type, id, inStock }),
      () => track(inStock ? 'menu_stock_restored' : 'menu_marked_out_of_stock', { type }));

  const addCategory = () => {
    const name = newCategory.trim();
    if (!name || !canEdit) return;
    const sortOrder = menu.data.categories.length;
    return update(() => partnerCreateCategory(rid, { name, sortOrder }),
      () => setDraft((previous) => previous.rid === rid ? { rid, name: '' } : previous));
  };

  const allItems = menu.data.categories.flatMap((c) => c.items);
  const outOfStock = allItems.filter((i) => !i.inStock).length;

  return (
    <Screen padded={false} tone="surface">
      <SectionList
        refreshing={menu.isRefetching}
        onRefresh={() => void menu.refetch()}
        sections={menu.data.categories.map((c) => ({ title: c.name, category: c, data: c.items }))}
        keyExtractor={(i) => i.id}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxxl }}
        ListHeaderComponent={
          <View style={{ gap: spacing.lg }}>
            <ScreenTitle
              title="Menu"
              subtitle={menu.data.categories.length ? 'Update availability during service' : canEdit ? 'Add a category to get started.' : 'Your menu has no categories yet.'}
              right={canEdit && menu.data.categories.length > 0 ? <Button title="Add item" disabled={saving} icon="add" size="sm" onPress={() => router.push('/menu/item')} /> : undefined}
            />
            <Row>
              <Stat label="Dishes" value={allItems.length} icon="restaurant" tone="brand" />
              <Stat label="In stock" value={allItems.length - outOfStock} icon="checkmark-circle" tone="success" />
              <Stat label="Sold out" value={outOfStock} icon="close-circle" tone={outOfStock ? 'danger' : 'neutral'} />
            </Row>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Row gap={spacing.sm} style={{ marginTop: spacing.lg, marginBottom: spacing.xs }}>
            <Text variant="heading" style={{ flex: 1 }}>{section.title}</Text>
            {section.category.isActive ? <Text variant="label" subtle>{section.data.length} items</Text> : <Badge label="Hidden" icon="eye-off" />}
          </Row>
        )}
        renderItem={({ item }) => (
          <Card style={{ gap: spacing.sm, opacity: item.isActive ? 1 : 0.55 }} onPress={canEdit && !saving ? () => router.push({ pathname: '/menu/item', params: { id: item.id } }) : undefined}>
            <Row gap={spacing.md}>
              <VegMark veg={item.isVeg} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="subheading" numberOfLines={1}>{item.name}</Text>
                <Row gap={spacing.sm}>
                  <Text variant="label" muted>{formatPaise(item.pricePaise)}</Text>
                  {item.isBestseller ? <Badge label="Bestseller" tone="sun" icon="star" /> : null}
                  {!item.isActive ? <Badge label="Hidden" /> : null}
                </Row>
              </View>
              <View style={{ alignItems: 'center', gap: 2 }}>
                <Toggle disabled={saving || current.status !== 'active'} value={item.inStock} onValueChange={(v) => setStock('item', item.id, v)} tone="success" accessibilityLabel={`${item.name} in stock`} />
                <Text variant="caption" color={item.inStock ? t.successText : t.dangerText} style={{ fontSize: 10, fontWeight: '700' }}>{item.inStock ? 'IN STOCK' : 'SOLD OUT'}</Text>
              </View>
            </Row>
            {item.variants.length || item.addonGroups.length ? (
              <View style={[styles.options, { borderColor: t.border }]}>
                {item.variants.map((v) => (
                  <Row key={v.id} justify="space-between">
                    <Text variant="label" muted style={{ flex: 1 }}>{v.name} · {formatPaise(v.pricePaise)}</Text>
                    <Toggle disabled={saving || current.status !== 'active'} value={v.inStock} onValueChange={(val) => setStock('variant', v.id, val)} tone="success" accessibilityLabel={`${v.name} in stock`} />
                  </Row>
                ))}
                {item.addonGroups.flatMap((g) => g.addons).map((a) => (
                  <Row key={a.id} justify="space-between">
                    <Text variant="label" muted style={{ flex: 1 }}>+ {a.name}</Text>
                    <Toggle disabled={saving || current.status !== 'active'} value={a.inStock} onValueChange={(val) => setStock('addon', a.id, val)} tone="success" accessibilityLabel={`${a.name} in stock`} />
                  </Row>
                ))}
              </View>
            ) : null}
          </Card>
        )}
        ListFooterComponent={
          canEdit ? (
            <Card style={{ gap: spacing.md, marginTop: spacing.xl }}>
              <Text variant="heading">New category</Text>
              <Row style={{ alignItems: 'flex-start' }}>
                <View style={{ flex: 1 }}><Input placeholder="e.g. Starters, Desserts" icon="folder-open-outline" accessibilityLabel="New category name" value={newCategory} maxLength={60} editable={!saving} onChangeText={(name) => setDraft({ rid, name })} /></View>
                <Button title="Add" disabled={saving || !newCategory.trim()} kind="secondary" onPress={addCategory} style={{ minHeight: 52 }} />
              </Row>
            </Card>
          ) : undefined
        }
      />
    </Screen>
  );
}

function Stat({ label, value, icon, tone }: { label: string; value: number; icon: IconName; tone: Tone }) {
  const t = useTheme();
  const c = toneColors(t, tone);
  return (
    <View style={[styles.stat, { backgroundColor: t.surfaceRaised }]}>
      <Icon name={icon} size={18} color={c.fg} />
      <Text variant="title" style={{ fontSize: 22 }}>{value}</Text>
      <Text variant="caption" muted>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  options: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, marginLeft: 27, gap: spacing.xs },
  stat: { flex: 1, borderRadius: radius.md, padding: spacing.md, gap: 2 },
});
