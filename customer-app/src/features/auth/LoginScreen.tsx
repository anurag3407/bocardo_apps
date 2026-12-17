import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Keyboard, KeyboardAvoidingView, Linking, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { normalizePhone, sendOtp } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { Art, Button, Input, Logo, radius, spacing, Text, useMotion, useTheme } from '@/ui';

function viewPolicy(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert("Couldn't open this link", 'Please try again later.'));
}
export function LoginScreen({ headline = 'Your favourites,\nat your door.', tag }: { headline?: string; tag?: string }) {
  const t = useTheme();
  const motion = useMotion();
  const sending = useRef(false);
  const { height, width, fontScale } = useWindowDimensions();
  const compact = height < 720 || width / fontScale < 360;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // the hero flexes to fill the screen, so without this the sheet stays under the keyboard
  useEffect(() => {
    const toSheet = () => scroll.current?.scrollToEnd({ animated: motion });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // rAF catches the resize; the delayed call lands after the keyboard animation settles
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      requestAnimationFrame(toSheet);
      clearTimeout(timer);
      timer = setTimeout(toSheet, 300);
    });
    return () => {
      sub.remove();
      clearTimeout(timer);
    };
  }, [motion]);

  const submit = async () => {
    const normalized = normalizePhone(phone);
    if (!normalized) return setError('Enter a valid 10-digit mobile number');
    if (sending.current) return;
    sending.current = true;
    setError(null);
    setLoading(true);
    try {
      await sendOtp(normalized);
      router.push({ pathname: '/verify', params: { phone: normalized } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      sending.current = false;
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.sky }}>
      {/* the hero is always light, so system icons need dark glyphs for contrast */}
      <StatusBar style="dark" />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView ref={scroll} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" bounces={false}>
          <SafeAreaView edges={['top']} style={styles.hero}>
            <Logo size={compact ? 46 : 54} wordmark onCyan tag={tag} />
            <View style={{ gap: spacing.md }}>
              <View style={styles.stickers} accessible={false}>
                <View style={[styles.sticker, { backgroundColor: t.lime, transform: [{ rotate: '-10deg' }] }]}>
                  <Art name="noodles" size={compact ? 54 : 72} motion="pop" />
                </View>
                <View style={[styles.sticker, { backgroundColor: '#FFFDEF', transform: [{ rotate: '7deg' }] }]}>
                  <Art name="burger" size={compact ? 60 : 84} motion="pop" />
                </View>
                <View style={[styles.sticker, { backgroundColor: t.sun, transform: [{ rotate: '-8deg' }] }]}>
                  <Art name="chai" size={compact ? 50 : 68} motion="pop" />
                </View>
              </View>
              <Text variant="display" color={t.ink} style={{ fontSize: compact ? 32 : 40, lineHeight: compact ? 37 : 46 }}>{headline}</Text>
            </View>
          </SafeAreaView>

          <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
            <View style={styles.form}>
            <View style={styles.divider}>
              <View style={[styles.rule, { backgroundColor: t.border }]} />
              <Text variant="label" muted>Log in or sign up</Text>
              <View style={[styles.rule, { backgroundColor: t.border }]} />
            </View>
            <Input
              prefix="+91"
              placeholder="Enter mobile number"
              accessibilityLabel="Mobile number, +91"
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              editable={!loading}
              maxLength={16}
              value={phone}
              onChangeText={(v) => {
                setPhone(v);
                if (error) setError(null);
              }}
              error={error}
              onSubmitEditing={submit}
              style={{ fontSize: 17, fontWeight: '600', letterSpacing: 0.5 }}
            />
            <Button title="Send verification code" size="lg" loading={loading} disabled={phone.replace(/\D/g, '').length < 10} onPress={submit} />
            <Text variant="caption" subtle center>
              {"By continuing, you agree to Bocardo's "}
              <Text
                variant="caption"
                color={t.brandText}
                style={{ textDecorationLine: 'underline' }}
                accessibilityRole="link"
                onPress={() => viewPolicy(`${env.webUrl}/terms`)}
              >
                Terms of Service
              </Text>
              {' and '}
              <Text
                variant="caption"
                color={t.brandText}
                style={{ textDecorationLine: 'underline' }}
                accessibilityRole="link"
                onPress={() => viewPolicy(`${env.webUrl}/privacy`)}
              >
                Privacy Policy
              </Text>
              {'.'}
            </Text>
            </View>
          </SafeAreaView>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { width: '100%', maxWidth: 600, alignSelf: 'center', flexGrow: 1, gap: spacing.lg, minHeight: 270, justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingTop: spacing.xl, paddingBottom: spacing.xxl },
  stickers: { flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.sm },
  sticker: { borderRadius: 96, padding: 9, borderWidth: 2, borderColor: '#0A2028', marginLeft: -8 },
  form: { width: '100%', maxWidth: 552, alignSelf: 'center', gap: spacing.lg },
  sheet: { borderTopLeftRadius: radius.xl + 4, borderTopRightRadius: radius.xl + 4, padding: spacing.xl, gap: spacing.lg },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xs },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
