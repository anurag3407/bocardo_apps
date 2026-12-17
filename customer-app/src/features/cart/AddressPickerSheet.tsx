import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Address } from '@/core/api/generated/model';
import { Badge, Button, Icon, IconBadge, IconButton, radius, Row, spacing, Text, useTheme } from '@/ui';

interface AddressPickerSheetProps {
  visible: boolean;
  addresses: Address[];
  selectedId: string | null;
  onSelect: (address: Address) => void;
  onAddNew: () => void;
  onClose: () => void;
}

export function addressDisplayLabel(a: Pick<Address, 'label' | 'line1'>): string {
  return a.label === 'other' ? a.line1 : a.label[0].toUpperCase() + a.label.slice(1);
}

/** Modal address selector opened from the Checkout delivery header. */
export function AddressPickerSheet({ visible, addresses, selectedId, onSelect, onAddNew, onClose }: AddressPickerSheetProps) {
  const t = useTheme();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: t.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Dismiss address picker" />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
          <Row justify="space-between">
            <Text variant="title" style={{ fontSize: 19, flex: 1 }}>Choose delivery address</Text>
            <IconButton name="close" label="Close address picker" onPress={onClose} size={34} />
          </Row>

          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: spacing.sm }} showsVerticalScrollIndicator={false}>
            {addresses.map((a) => {
              const selected = selectedId === a.id;
              return (
                <Pressable
                  key={a.id}
                  disabled={!a.serviceable}
                  onPress={() => {
                    onSelect(a);
                    onClose();
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: !a.serviceable }}
                  style={[
                    styles.choice,
                    {
                      borderColor: selected ? t.brand : t.border,
                      backgroundColor: selected ? t.brandSoft : t.surfaceRaised,
                      opacity: a.serviceable ? 1 : 0.5,
                    },
                  ]}>
                  <IconBadge
                    name={a.label === 'home' ? 'home' : a.label === 'work' ? 'briefcase' : 'location'}
                    size={38}
                    shape="square"
                    background={selected ? t.surfaceRaised : t.surface}
                    color={selected ? t.brandText : t.textMuted}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Row gap={spacing.xs} style={{ flexWrap: 'wrap' }}>
                      <Text variant="subheading" numberOfLines={2} style={{ flexShrink: 1 }}>{addressDisplayLabel(a)}</Text>
                      {a.isDefault ? <Badge label="Default" tone="brand" /> : null}
                      {!a.serviceable ? <Badge label="Outside zone" tone="danger" /> : null}
                    </Row>
                    <Text variant="caption" muted numberOfLines={2}>
                      {[a.line1, a.line2, a.landmark].filter(Boolean).join(', ')}
                    </Text>
                  </View>
                  <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={selected ? t.brand : t.textSubtle} />
                </Pressable>
              );
            })}
          </ScrollView>

          <Button
            title="Add new address"
            icon="add"
            kind={addresses.some((a) => a.serviceable) ? 'secondary' : 'primary'}
            onPress={() => {
              onClose();
              onAddNew();
            }}
          />
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '90%', width: '100%', maxWidth: 680, alignSelf: 'center', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, gap: spacing.lg },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1.5, borderRadius: radius.md, padding: spacing.md },
});
