import { useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { MenuItem, PartnerMenuDto } from '@/core/api/generated/model';
import { useSession } from '@/core/auth/session-store';
import { parsePricePaise } from './menu-policy';
import { Alert } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getPartnerMenuQueryKey, partnerCreateItem, partnerUpdateItem, usePartnerMenu } from '@/core/api/generated/partner/partner';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { Button, Card, Chip, Divider, EmptyState, ErrorState, Input, ListItem, Loading, Row, Screen, Segmented, spacing, Text, Toggle, type IconName } from '@/ui';
import { track } from '@/core/telemetry';

/** Create or edit a dish. Variants/add-ons are managed via the API's options endpoint (admin tooling). */
export function ItemEditorScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const outlet = useCurrentRestaurant();
  const rid = outlet.current?.id ?? '';
  const menu = usePartnerMenu(rid, { query: { enabled: !!rid } });
  if (outlet.isLoading || menu.isLoading) return <Loading label="Opening menu…" />;
  if (!rid || !outlet.current) return <ErrorState error={outlet.error} onRetry={() => void outlet.refetch()} />;
  if (outlet.current.memberRole === 'staff' || outlet.current.status !== 'active') {
    return <EmptyState title="Menu editing unavailable" message="Only owners and managers of active outlets can edit dishes." />;
  }
  if (!menu.data || menu.error) return <ErrorState error={menu.error} onRetry={() => void menu.refetch()} />;
  const existing = menu.data.categories.flatMap((c) => c.items).find((i) => i.id === id);
  if (id && !existing) return <EmptyState title="Dish not found" message="Check the outlet or refresh the menu." action={{ label: 'Refresh', onPress: () => void menu.refetch() }} />;
  if (!menu.data.categories.length) return <EmptyState title="Create a category first" message="On the menu page, add a category for your first dish." action={{ label: 'Back to menu', onPress: () => router.back() }} />;
  // Mount only after data arrives. A missing edit target must never become a create.
  return <DishForm key={rid + ':' + (id ?? 'new')} rid={rid} menu={menu.data} existing={existing} />;
}

function DishForm({ rid, menu, existing }: { rid: string; menu: PartnerMenuDto; existing?: MenuItem }) {
  const qc = useQueryClient();
  const owner = useSession((state) => state.session?.user.id);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [form, setForm] = useState({
    name: existing?.name ?? '',
    description: existing?.description ?? '',
    price: existing ? String(existing.pricePaise / 100) : '',
    categoryId: existing?.categoryId ?? menu.categories[0]?.id ?? '',
    isVeg: existing?.isVeg ?? true,
    isBestseller: existing?.isBestseller ?? false,
    isActive: existing?.isActive ?? true,
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (inFlight.current) return;
    const pricePaise = parsePricePaise(form.price);
    if (!form.name.trim() || pricePaise === null || !menu.categories.some((c) => c.id === form.categoryId)) {
      return Alert.alert('Check the details', 'Choose a category, add a name and enter a price from ₹1 to ₹10,000 with up to two decimal places.');
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const body = { name: form.name.trim(), description: form.description || null, pricePaise, categoryId: form.categoryId, isVeg: form.isVeg, isBestseller: form.isBestseller };
      const updated = existing
        ? await partnerUpdateItem(rid, existing.id, { ...body, isActive: form.isActive })
        : await partnerCreateItem(rid, { ...body, maxPerOrder: 10, sortOrder: 0 });
      if (owner !== useSession.getState().session?.user.id) return;
      await qc.cancelQueries({ queryKey: getPartnerMenuQueryKey(rid) });
      if (owner !== useSession.getState().session?.user.id) return;
      qc.setQueryData(getPartnerMenuQueryKey(rid), updated);
      track(existing ? 'menu_item_updated' : 'menu_item_created', { is_veg: form.isVeg, is_bestseller: form.isBestseller });
      if (mounted.current) router.back();
    } catch (e) {
      if (mounted.current) Alert.alert('Could not save', errorMessage(e));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const toggle = (key: 'isBestseller' | 'isActive', icon: IconName, label: string, subtitle: string) => (
    <ListItem icon={icon} title={label} subtitle={subtitle} chevron={false} right={<Toggle value={form[key]} onValueChange={(v) => setForm((f) => ({ ...f, [key]: v }))} accessibilityLabel={label} />} />
  );

  return (
    <Screen scroll tone="surface" edges={['bottom']} footer={<Button title={existing ? 'Save changes' : 'Create item'} icon="checkmark" size="lg" loading={saving} onPress={save} />}>
      <Stack.Screen options={{ title: existing ? 'Edit item' : 'New item' }} />
      <Card style={{ gap: spacing.lg }}>
        <Input label="Name" maxLength={100} placeholder="e.g. Paneer Butter Masala" value={form.name} onChangeText={(v) => setForm((f) => ({ ...f, name: v }))} />
        <Input label="Description" maxLength={500} placeholder="What makes it special?" value={form.description} onChangeText={(v) => setForm((f) => ({ ...f, description: v }))} multiline />
        <Input label="Price" prefix="₹" keyboardType="decimal-pad" placeholder="0" value={form.price} onChangeText={(v) => setForm((f) => ({ ...f, price: v }))} />
      </Card>
      <Card style={{ gap: spacing.md }}>
        <Text variant="heading">Food type</Text>
        <Segmented
          value={form.isVeg ? 'veg' : 'nonveg'}
          onChange={(k) => setForm((f) => ({ ...f, isVeg: k === 'veg' }))}
          options={[{ key: 'veg', label: 'Vegetarian' }, { key: 'nonveg', label: 'Non-veg' }]}
        />
        <Text variant="heading" style={{ marginTop: spacing.sm }}>Category</Text>
        <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
          {menu.categories.map((c) => (
            <Chip key={c.id} label={c.name} icon={form.categoryId === c.id ? 'checkmark' : undefined} active={form.categoryId === c.id} onPress={() => setForm((f) => ({ ...f, categoryId: c.id }))} />
          ))}
        </Row>
      </Card>
      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        {toggle('isBestseller', 'star-outline', 'Bestseller', 'Highlight this dish on your menu')}
        {existing ? (
          <>
            <Divider inset={48} />
            {toggle('isActive', 'eye-outline', 'Visible on menu', 'Hide without deleting it')}
          </>
        ) : null}
      </Card>
    </Screen>
  );
}
