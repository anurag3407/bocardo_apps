import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatPaise } from '@/lib/format';
import { Icon, IconBadge, IconButton, radius, Row, spacing, Text, useTheme, type IconName } from '@/ui';

interface PaymentMethodSheetProps {
  visible: boolean;
  selected: 'online' | 'cod';
  codAvailable: boolean;
  totalPaise?: number;
  onSelect: (method: 'online' | 'cod') => void;
  onClose: () => void;
}

/** Zomato-style payment method picker opened from the sticky checkout bar. */
export function PaymentMethodSheet({ visible, selected, codAvailable, totalPaise, onSelect, onClose }: PaymentMethodSheetProps) {
  const t = useTheme();

  const pick = (method: 'online' | 'cod') => {
    onSelect(method);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: t.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Dismiss payment options" />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
          <Row justify="space-between" style={styles.header}>
            <View style={{ gap: 2, flex: 1 }}>
              <Text variant="title" style={{ fontSize: 19 }}>Pay using</Text>
              {totalPaise !== undefined ? (
                <Text variant="caption" muted>Amount payable: {formatPaise(totalPaise)}</Text>
              ) : null}
            </View>
            <IconButton name="close" label="Close payment methods" onPress={onClose} size={34} />
          </Row>

          <ScrollView contentContainerStyle={{ gap: spacing.md }}>
            <OptionRow
              icon="card"
              title="UPI, cards & netbanking"
              subtitle="GPay, PhonePe, Paytm, cards via Razorpay"
              active={selected === 'online'}
              onPress={() => pick('online')}
            />
            <OptionRow
              icon="cash"
              title="Cash on delivery"
              subtitle={codAvailable ? 'Pay cash or UPI to the delivery partner' : 'Unavailable for this order'}
              active={selected === 'cod'}
              disabled={!codAvailable}
              onPress={() => pick('cod')}
            />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function OptionRow({
  icon,
  title,
  subtitle,
  active,
  disabled,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ checked: active, disabled }}
      style={[
        styles.option,
        {
          borderColor: active ? t.brand : t.border,
          backgroundColor: active ? t.brandSoft : t.surfaceRaised,
          opacity: disabled ? 0.45 : 1,
        },
      ]}>
      <IconBadge name={icon} size={40} shape="square" background={active ? t.surfaceRaised : t.surface} color={active ? t.brandText : t.textMuted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="subheading">{title}</Text>
        <Text variant="caption" muted>{subtitle}</Text>
      </View>
      <Icon name={active ? 'radio-button-on' : 'radio-button-off'} size={22} color={active ? t.brand : t.textSubtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '88%', width: '100%', maxWidth: 680, alignSelf: 'center', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, gap: spacing.lg },
  header: { alignItems: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1.5, borderRadius: radius.md, padding: spacing.md },
});
