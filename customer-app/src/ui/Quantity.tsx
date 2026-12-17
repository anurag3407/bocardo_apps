import { Pressable, StyleSheet, View } from 'react-native';
import { Icon } from './Icon';
import { Text } from './Text';
import { radius, useTheme } from './theme';

/** Distinct 44pt buttons. Never let overlapping hit slop add instead of remove. */
export function Quantity({ label, value, onMinus, onPlus, disablePlus }: {
  label: string;
  value: number;
  onMinus: () => void;
  onPlus: () => void;
  disablePlus?: boolean;
}) {
  const t = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: t.ink, borderColor: t.sky }]}>
      <Pressable onPress={onMinus} accessibilityRole="button" accessibilityLabel={'Remove one ' + label} style={styles.tap}>
        <Icon name={value === 1 ? 'trash-outline' : 'remove'} size={19} color={t.textInverse} />
      </Pressable>
      <Text variant="subheading" color={t.textInverse} center accessibilityLiveRegion="polite" style={{ minWidth: 18, fontWeight: '800' }}>{value}</Text>
      <Pressable disabled={disablePlus} onPress={onPlus} accessibilityRole="button" accessibilityLabel={'Add one ' + label} accessibilityState={{ disabled: !!disablePlus }} style={styles.tap}>
        <Icon name="add" size={20} color={disablePlus ? '#789299' : t.lime} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md },
  tap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
