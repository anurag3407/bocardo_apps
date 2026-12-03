import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePreferences, type AppearancePref } from '@/core/preferences/preferences-store';
import { Icon, IconButton } from './Icon';
import { Row } from './States';
import { Text } from './Text';
import { colors, radius, spacing, useTheme } from './theme';

export const APPEARANCE_LABEL: Record<AppearancePref, string> = { system: 'System', light: 'Light', dark: 'Dark' };

const OPTIONS: { key: AppearancePref; hint: string }[] = [
  { key: 'light', hint: 'Always light' },
  { key: 'dark', hint: 'Easy on the eyes' },
  { key: 'system', hint: 'Match the phone' },
];

/** Light / Dark / System picker. The choice applies at once, so the sheet itself previews it. */
export function AppearanceSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const appearance = usePreferences((s) => s.appearance);
  const setAppearance = usePreferences((s) => s.setAppearance);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: t.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close appearance options" />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
          <Row justify="space-between">
            <View style={{ gap: 2 }}>
              <Text variant="title" style={{ fontSize: 20 }}>Appearance</Text>
              <Text variant="caption" muted>Choose how Bocardo looks to you</Text>
            </View>
            <IconButton name="close" label="Close" onPress={onClose} size={34} />
          </Row>
          <View style={styles.options} accessibilityRole="radiogroup">
            {OPTIONS.map((o) => {
              const active = appearance === o.key;
              return (
                <Pressable
                  key={o.key}
                  onPress={() => setAppearance(o.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={`${APPEARANCE_LABEL[o.key]}, ${o.hint}`}
                  style={styles.option}>
                  <View style={[styles.frame, { borderColor: active ? t.brand : t.border }]}>
                    <Preview mode={o.key} />
                  </View>
                  <Text variant="subheading" style={{ fontWeight: active ? '800' : '600' }}>{APPEARANCE_LABEL[o.key]}</Text>
                  <Text variant="caption" muted center>{o.hint}</Text>
                  <Icon name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={active ? t.brand : t.textSubtle} />
                </Pressable>
              );
            })}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

/** A tiny phone screen in the given scheme; `system` shows light and dark side by side. */
function Preview({ mode }: { mode: AppearancePref }) {
  if (mode === 'system') {
    return (
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
        <MiniScreen scheme="light" />
        <MiniScreen scheme="dark" />
      </View>
    );
  }
  return <MiniScreen scheme={mode} />;
}

function MiniScreen({ scheme }: { scheme: 'light' | 'dark' }) {
  const c = colors[scheme];
  return (
    <View style={{ flex: 1, backgroundColor: c.surface, padding: 7, gap: 5, overflow: 'hidden' }}>
      <View style={[styles.bar, { width: '70%', backgroundColor: c.border }]} />
      <View style={[styles.card, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
        <View style={{ height: 22, borderRadius: 4, backgroundColor: c.skySoft }} />
        <View style={[styles.bar, { width: '80%', backgroundColor: c.text, opacity: 0.75 }]} />
        <View style={[styles.bar, { width: '50%', backgroundColor: c.textMuted, opacity: 0.6 }]} />
      </View>
      <View style={[styles.bar, { width: '40%', height: 8, backgroundColor: c.brand, borderRadius: 4 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.lg, gap: spacing.xl },
  options: { flexDirection: 'row', gap: spacing.md, paddingBottom: spacing.sm },
  option: { flex: 1, alignItems: 'center', gap: spacing.xs },
  frame: { width: '100%', aspectRatio: 0.72, borderRadius: radius.md + 2, borderWidth: 2, overflow: 'hidden', marginBottom: spacing.xs },
  card: { borderRadius: 6, borderWidth: StyleSheet.hairlineWidth, padding: 4, gap: 4 },
  bar: { height: 5, borderRadius: 3 },
});
