import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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

/**
 * Promo card for carousels: gradient fill, bold headline, a short line and a big emoji as the
 * illustration (no image download, so it renders instantly and costs no bandwidth).
 */
export function OfferCard({
  title,
  subtitle,
  emoji,
  gradient = 'offer',
  cta,
  onPress,
  width = 300,
}: {
  title: string;
  subtitle?: string;
  emoji?: string;
  gradient?: GradientName;
  cta?: string;
  onPress?: () => void;
  width?: number;
}) {
  const dark = gradient !== 'fresh';
  const fg = dark ? '#FFFFFF' : '#0B1B26';
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${title}. ${subtitle ?? ''}`} style={({ pressed }) => [{ width, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      <Gradient name={gradient} style={styles.offer}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="title" color={fg} style={{ fontSize: 22, lineHeight: 26 }} numberOfLines={2}>{title}</Text>
          {subtitle ? <Text variant="label" color={fg} style={{ opacity: 0.9 }} numberOfLines={2}>{subtitle}</Text> : null}
          {cta ? (
            <View style={[styles.offerCta, { backgroundColor: dark ? 'rgba(255,255,255,0.22)' : 'rgba(11,27,38,0.12)' }]}>
              <Text variant="label" color={fg} style={{ fontWeight: '800' }}>{cta}</Text>
              <Icon name="arrow-forward" size={14} color={fg} />
            </View>
          ) : null}
        </View>
        {emoji ? <Text style={styles.offerEmoji} accessible={false}>{emoji}</Text> : null}
      </Gradient>
    </Pressable>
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
  offer: { borderRadius: radius.lg + 2, padding: spacing.lg, minHeight: 132, flexDirection: 'row', alignItems: 'center', gap: spacing.md, overflow: 'hidden' },
  offerCta: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill },
  offerEmoji: { fontSize: 64, lineHeight: 76 },
  ribbon: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.sm, alignSelf: 'flex-start' },
});

