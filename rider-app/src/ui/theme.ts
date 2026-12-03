import { Platform, useColorScheme, type ViewStyle } from 'react-native';
import { usePreferences } from '@/core/preferences/preferences-store';

/**
 * Bocardo design tokens (Material 3 roles), derived from the logo: sky blue disc, lime +
 * sunflower bowls, ink outline — plus a warm tomato accent for offers, as food apps use.
 * Components read colors only from here.
 *  - `brand` fills CTAs; `brandText` is the blue for small text and icons on light surfaces
 *  - `success` / `warning` / `danger` are fills; the matching `*Text` tokens are AA-contrast
 *    foregrounds in both themes (a fill that carries white text cannot also be readable as text)
 *  - `sky` / `lime` / `sun` are the logo colors, used for hero areas and highlights with `ink` text
 */
const palette = {
  sky: '#6CDCF9',
  lime: '#B4F55A',
  sun: '#FFD452',
  ink: '#0B1B26',
  brand: '#0677A8',
  rating: '#177A34',
  success: '#0B7A3F',
  warning: '#A65F00',
  danger: '#CC2E39',
  veg: '#0F8A43',
  nonVeg: '#B5361F',
  /** Warm accent for offers, discounts and "trending" — never for status. */
  accent: '#F2542D',
  /** Deep end of the brand gradient. */
  brandDeep: '#04527A',
  peach: '#FFB088',
  grape: '#8B6CF6',
};

/** Gradient stops (top-left → bottom-right). Text on them is white unless noted. */
export const gradients = {
  /** Home hero: CTA blue → deep. Starts dark enough for white headings (≥3:1 for large text). */
  hero: ['#0890C9', '#0677A8', '#044A6E'],
  brand: ['#0596D1', '#04527A'],
  /** Offers: tangerine → tomato (white text). */
  offer: ['#F26B2D', '#D63A22'],
  /** Free delivery / savings: lime → green (ink text on the light end). */
  fresh: ['#C6F57A', '#2DB870'],
  /** Night-time / premium. */
  dusk: ['#8B6CF6', '#3B2C8F'],
  /** Bottom fade over food photos so white text stays readable. */
  scrim: ['rgba(11,27,38,0)', 'rgba(11,27,38,0.78)'],
} as const;

export const colors = {
  light: {
    ...palette,
    brandText: '#0672A3',
    brandSoft: '#E8F8FE',
    accentSoft: '#FFEDE7',
    accentText: '#C2371A',
    peachSoft: '#FFF1E8',
    grapeSoft: '#F1EDFF',
    skySoft: '#F1FBFF',
    limeSoft: '#F2FDE4',
    sunSoft: '#FFF7DB',
    successSoft: '#E7F6EE',
    warningSoft: '#FFF4E0',
    dangerSoft: '#FDECEE',
    dangerText: '#CC2E39',
    successText: '#0B7A3F',
    warningText: '#A65F00',
    background: '#FFFFFF',
    surface: '#F3F6F8',
    surfaceRaised: '#FFFFFF',
    border: '#E4E9ED',
    text: '#0B1B26',
    textMuted: '#5B6B77',
    textSubtle: '#63727E',
    textInverse: '#FFFFFF',
    overlay: 'rgba(11,27,38,0.5)',
    shadow: '#0B1B26',
  },
  dark: {
    ...palette,
    brandText: '#6CDCF9',
    brandSoft: '#0D2B38',
    accentSoft: '#3A1A12',
    accentText: '#FF9677',
    peachSoft: '#33231A',
    grapeSoft: '#231D3D',
    skySoft: '#0F2430',
    limeSoft: '#1D2A10',
    sunSoft: '#2E2610',
    successSoft: '#0F2A1C',
    warningSoft: '#2E2210',
    dangerSoft: '#341519',
    dangerText: '#FF8A93',
    successText: '#5BD68E',
    warningText: '#F2B33D',
    background: '#0B1117',
    surface: '#131B22',
    surfaceRaised: '#18222B',
    border: '#24313B',
    text: '#EEF3F6',
    textMuted: '#9CABB6',
    textSubtle: '#7C8B96',
    textInverse: '#FFFFFF',
    overlay: 'rgba(0,0,0,0.6)',
    shadow: '#000000',
  },
} as const;

export type ThemeColors = { [K in keyof typeof colors.light]: string };

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
/** Material 3 shape scale: small 8, medium 12, large 16–20, extra-large 28 (sheets, hero). */
export const radius = { sm: 8, md: 12, lg: 18, xl: 28, pill: 999 } as const;
export const font = {
  size: { xs: 12, sm: 13, md: 15, lg: 17, xl: 20, xxl: 24, display: 32 },
  weight: { regular: '400', medium: '500', semibold: '600', bold: '700', heavy: '800' },
} as const;

/** Soft, wide shadows (Swiggy-style cards float instead of being outlined). */
export function elevation(level: 1 | 2 | 3, t: ThemeColors): ViewStyle {
  const spec = { 1: [2, 8, 0.06, 2], 2: [6, 16, 0.08, 4], 3: [12, 28, 0.14, 10] }[level];
  return Platform.select<ViewStyle>({
    android: { elevation: spec[3], shadowColor: t.shadow },
    default: { shadowColor: t.shadow, shadowOffset: { width: 0, height: spec[0] }, shadowRadius: spec[1], shadowOpacity: spec[2] },
  });
}

/** The scheme in effect: the user's Appearance choice, or the OS setting when it is `system`. */
export function useColorMode(): 'light' | 'dark' {
  const system = useColorScheme();
  const pref = usePreferences((s) => s.appearance);
  if (pref !== 'system') return pref;
  return system === 'dark' ? 'dark' : 'light';
}

export function useTheme(): ThemeColors {
  return colors[useColorMode()];
}
