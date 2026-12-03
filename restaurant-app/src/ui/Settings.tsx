import { Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { Divider, Row } from './States';
import { Text } from './Text';
import { radius, spacing, useTheme } from './theme';

/** White rounded group with an accent-barred title, rows separated by inset hairlines. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  const rows = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  return (
    <View style={[styles.group, { backgroundColor: t.surfaceRaised }]}>
      <Row gap={spacing.md} style={styles.groupTitle}>
        <View style={[styles.accent, { backgroundColor: t.brand }]} />
        <Text variant="heading">{title}</Text>
      </Row>
      {rows.map((row, i) => (
        <Fragment key={i}>
          {i > 0 ? <View style={{ marginLeft: spacing.lg + 34, marginRight: spacing.lg }}><Divider /></View> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

export function SettingsRow({
  icon,
  leading,
  title,
  subtitle,
  value,
  right,
  onPress,
  destructive,
  chevron = !!onPress,
}: {
  icon?: IconName;
  leading?: ReactNode;
  title: string;
  subtitle?: string;
  value?: string;
  right?: ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  chevron?: boolean;
}) {
  const t = useTheme();
  const tint = destructive ? t.dangerText : t.text;
  const content = (
    <>
      <View style={styles.leading}>{leading ?? (icon ? <Icon name={icon} size={20} color={destructive ? t.dangerText : t.textMuted} /> : null)}</View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="subheading" color={tint} style={{ fontSize: 16, fontWeight: '500' }}>{title}</Text>
        {subtitle ? <Text variant="caption" muted numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {value ? <Text variant="label" muted style={{ fontWeight: '500' }}>{value}</Text> : null}
      {right}
      {chevron ? <Icon name="chevron-forward" size={18} color={t.textSubtle} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={value ? `${title}, ${value}` : title} style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface }]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { borderRadius: radius.lg, overflow: 'hidden', paddingBottom: spacing.xs },
  groupTitle: { paddingTop: spacing.lg, paddingBottom: spacing.sm },
  accent: { width: 4, height: 22, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  leading: { width: 22, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: 56 },
});
