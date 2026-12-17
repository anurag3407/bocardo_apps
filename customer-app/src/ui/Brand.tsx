import { useFonts } from 'expo-font';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, type TextStyle } from 'react-native';

const fonts = {
  OutfitRegular: require('../../assets/fonts/Outfit_400Regular.ttf'),
  OutfitSemibold: require('../../assets/fonts/Outfit_600SemiBold.ttf'),
  OutfitExtraBold: require('../../assets/fonts/Outfit_800ExtraBold.ttf'),
};

const FontsReady = createContext(false);
const Motion = createContext(false);
export const useMotion = () => useContext(Motion);

/** Fonts never delay auth or block a screen on a damaged install. Observe OS motion preferences once. */
export function BrandProvider({ children }: { children: ReactNode }) {
  const [ready] = useFonts(fonts);
  const [reduce, setReduce] = useState(true);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    let mounted = true;
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    const state = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (mounted) setReduce(v);
    }).catch(() => {});
    return () => { mounted = false; preference.remove(); state.remove(); };
  }, []);

  return (
    <FontsReady.Provider value={ready}>
      <Motion.Provider value={active && !reduce}>{children}</Motion.Provider>
    </FontsReady.Provider>
  );
}

// Each face is registered as its own family. Prevent synthesized bold on Android.
const faces = {
  regular: { fontFamily: 'OutfitRegular', fontWeight: 'normal' },
  semibold: { fontFamily: 'OutfitSemibold', fontWeight: 'normal' },
  heavy: { fontFamily: 'OutfitExtraBold', fontWeight: 'normal' },
} satisfies Record<string, TextStyle>;

export function useTypeface(weight?: TextStyle['fontWeight']) {
  const ready = useContext(FontsReady);
  if (!ready) return undefined;
  if (weight === 'bold' || Number(weight) >= 700) return faces.heavy;
  return Number(weight) >= 500 ? faces.semibold : faces.regular;
}
