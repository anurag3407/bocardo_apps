import { useTheme } from './theme';

/**
 * Colours for the native bottom tabs. Android's Material 3 bar otherwise falls back to the
 * system's dynamic palette (a muddy pill and tinted icons) when only `tintColor` is given.
 */
export function useTabBarStyle() {
  const t = useTheme();
  return {
    backgroundColor: t.background,
    tintColor: t.brand,
    indicatorColor: t.brandSoft,
    rippleColor: t.brandSoft,
    shadowColor: t.border,
    badgeBackgroundColor: t.accent,
    badgeTextColor: '#FFFFFF',
    iconColor: { default: t.textSubtle, selected: t.brandText },
    labelStyle: {
      default: { color: t.textMuted, fontSize: 12, fontWeight: '600' as const },
      selected: { color: t.brandText, fontSize: 12, fontWeight: '800' as const },
    },
    labelVisibilityMode: 'labeled' as const,
  };
}
