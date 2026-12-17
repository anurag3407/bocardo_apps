import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Art } from './Art';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { gradients, radius, spacing, useTheme } from './theme';

export type GradientName = keyof typeof gradients;

/** A view filled with one of the brand gradients (diagonal by default). */
export function Gradient({
  name = 'hero',
  style,
  children,
  vertical,
}: {
  name?: GradientName;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  vertical?: boolean;
}) {
  return (
    <LinearGradient
      colors={gradients[name] as unknown as [string, string, ...string[]]}
      start={vertical ? { x: 0.5, y: 0 } : { x: 0, y: 0 }}
      end={vertical ? { x: 0.5, y: 1 } : { x: 1, y: 1 }}
      style={style}>
      {children}
    </LinearGradient>
  );
}

/** Real, selectable coupon codes. Don't dress an informational code up as a dead button. */
export function OfferCard({ title, subtitle, code, width, tone }: {
  title: string;
  subtitle: string;
  code: string;
  width: number;
  tone: 'lime' | 'sun';
}) {
  const t = useTheme();
  return (
    <View style={[styles.offer, { width, backgroundColor: t[tone] }]}>
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Text variant="title" color={t.ink}>{title}</Text>
        <Text variant="label" color={t.ink}>{subtitle}</Text>
        <Text variant="label" selectable color={t.ink} style={{ fontWeight: '800' }}>Code: {code}</Text>
      </View>
      <Art name="ticket" size={62} />
    </View>
  );
}

/** Round initials avatar in a logo color, for people and kitchens without a photo. */
export function Avatar({ name, size = 44, tone = 'sky' }: { name: string; size?: number; tone?: 'sky' | 'lime' | 'sun' | 'peach' }) {
  const t = useTheme();
  const bg = { sky: t.sky, lime: t.lime, sun: t.sun, peach: t.peach }[tone];
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text color={t.ink} style={{ fontWeight: '800', fontSize: size * 0.38 }}>{initials || '•'}</Text>
    </View>
  );
}

/** Small corner ribbon for offers on cards ("50% OFF"), tomato by default. */
export function Ribbon({ label, icon = 'pricetag' }: { label: string; icon?: IconName }) {
  return (
    <Gradient name="offer" style={styles.ribbon}>
      <Icon name={icon} size={11} color="#FFFFFF" />
      <Text variant="caption" color="#FFFFFF" style={{ fontWeight: '800', letterSpacing: 0.2 }} numberOfLines={1}>{label}</Text>
    </Gradient>
  );
}

const styles = StyleSheet.create({
  offer: { borderRadius: radius.lg + 2, padding: spacing.lg, minHeight: 108, flexDirection: 'row', alignItems: 'center', gap: spacing.md, overflow: 'hidden' },
  ribbon: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.sm, alignSelf: 'flex-start' },
});
