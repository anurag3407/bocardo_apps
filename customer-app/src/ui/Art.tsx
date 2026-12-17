import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useMotion } from './Brand';
import { useTheme } from './theme';

const pictures = {
  cloche: require('../../assets/brand/cloche.svg'),
  burger: require('../../assets/brand/burger.svg'),
  pizza: require('../../assets/brand/pizza.svg'),
  noodles: require('../../assets/brand/noodles.svg'),
  rice: require('../../assets/brand/rice.svg'),
  pot: require('../../assets/brand/pot.svg'),
  wrap: require('../../assets/brand/wrap.svg'),
  cake: require('../../assets/brand/cake.svg'),
  chai: require('../../assets/brand/chai.svg'),
  salad: require('../../assets/brand/salad.svg'),
  drumstick: require('../../assets/brand/drumstick.svg'),
  bag: require('../../assets/brand/bag.svg'),
  scooter: require('../../assets/brand/scooter.svg'),
  ticket: require('../../assets/brand/ticket.svg'),
  done: require('../../assets/brand/done.svg'),
};
export type ArtName = keyof typeof pictures;

const foods: [RegExp, ArtName][] = [
  [/biryani|rice|pulao/i, 'rice'], [/pizza|italian/i, 'pizza'], [/burger|american|fast/i, 'burger'],
  [/chinese|asian|momo|noodle|ramen/i, 'noodles'], [/south|dosa|roll|wrap/i, 'wrap'],
  [/dessert|sweet|bakery|cake|ice cream/i, 'cake'], [/beverage|juice|shake|tea|coffee|cafe/i, 'chai'],
  [/healthy|salad|vegan/i, 'salad'], [/chicken|bbq|tandoor|grill/i, 'drumstick'],
  [/curry|thali|dal|north|punjabi|mughlai/i, 'pot'],
];

export function foodArt(label?: string): ArtName {
  return foods.find(([re]) => re.test(label ?? ''))?.[1] ?? 'cloche';
}

/** Local vectors only. One spring on an intentional state change, or a bounded loading bounce. */
export function Art({ name, size = 52, motion = 'still' }: { name: ArtName; size?: number; motion?: 'pop' | 'loading' | 'still' }) {
  const animate = useMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!animate || motion === 'still') return;
    v.setValue(1);
    const animation = motion === 'loading'
      ? Animated.loop(Animated.sequence([
          Animated.timing(v, { toValue: 0, duration: 380, useNativeDriver: true, isInteraction: false }),
          Animated.timing(v, { toValue: 1, duration: 380, useNativeDriver: true, isInteraction: false }),
        ]), { iterations: 5 })
      : Animated.spring(v, { toValue: 0, stiffness: 255, damping: 12, mass: 0.65, useNativeDriver: true, isInteraction: false });
    animation.start();
    return () => { animation.stop(); v.setValue(0); };
  }, [animate, motion, name, v]);
  const art = <Image source={pictures[name]} accessible={false} contentFit="contain" style={{ width: size, height: size }} />;
  if (!animate || motion === 'still') return art;
  return (
    <Animated.View accessible={false} style={{ transform: [
      { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, motion === 'loading' ? -7 : 3] }) },
      { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] }) },
      { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-7deg'] }) },
    ] }}>
      {art}
    </Animated.View>
  );
}

/** Don't leave a blank rectangle when a kitchen has no photo or a CDN request fails. */
export function FoodPhoto({ uri, name, style, size = 74 }: { uri?: string | null; name?: string; style?: StyleProp<ViewStyle>; size?: number }) {
  const t = useTheme();
  const animate = useMotion();
  const [failed, setFailed] = useState<string>();
  return (
    <View style={[{ backgroundColor: t.skySoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, style]}>
      {uri && failed !== uri ? (
        <Image source={uri} recyclingKey={uri} style={StyleSheet.absoluteFill} contentFit="cover" transition={animate ? 150 : 0} onError={() => setFailed(uri)} accessible={false} />
      ) : (
        <Art name={foodArt(name)} size={size} />
      )}
    </View>
  );
}
