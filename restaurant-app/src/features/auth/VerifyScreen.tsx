import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { sendOtp, verifyOtp } from '@/core/auth/auth-actions';
import { Button, Icon, IconButton, radius, Screen, spacing, Text, useTheme } from '@/ui';

// Keep a single pending challenge. Autofill can fire before a manual verification tap.
const RESEND_AFTER_S = 60;
const LENGTH = 6;

export function VerifyScreen() {
  const t = useTheme();
  const { phone } = useLocalSearchParams<{ phone: string }>();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const active = useRef(false);
  const [wait, setWait] = useState(RESEND_AFTER_S);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const verify = async (value = code) => {
    if (value.length !== LENGTH || active.current) return;
    active.current = true;
    setLoading(true);
    setError(null);
    try {
      // the session store reacts to the new session and the router guard navigates
      await verifyOtp(phone, value);
    } catch (e) {
      setError((e as Error).message || 'Invalid code');
    } finally {
      active.current = false;
      setLoading(false);
    }
  };

  const resend = async () => {
    if (active.current || wait > 0) return;
    active.current = true;
    setCode('');
    setError(null);
    setResending(true);
    try {
      await sendOtp(phone);
      setWait(RESEND_AFTER_S);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      active.current = false;
      setResending(false);
    }
  };

  const pretty = phone?.startsWith('+91') ? `+91 ${phone.slice(3, 8)} ${phone.slice(8)}` : phone;

  return (
    <Screen scroll>
      <IconButton name="arrow-back" label="Back" onPress={() => router.back()} />
      <View style={{ gap: spacing.sm }}>
        <Text variant="title">Enter verification code</Text>
        <Text muted>
          We sent a {LENGTH}-digit code to <Text variant="subheading">{pretty}</Text>
        </Text>
      </View>

      {/* one invisible full-size input drives the six boxes so SMS autofill, paste and
          screen readers get a normal labelled text field instead of six stray digits */}
      <View style={styles.boxesWrap}>
        <View style={styles.boxes} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: LENGTH }, (_, i) => {
            const filled = i < code.length;
            const current = i === code.length && !loading;
            return (
              <View
                key={i}
                style={[
                  styles.box,
                  { borderColor: error ? t.danger : current ? t.brand : filled ? t.text : t.border, backgroundColor: filled ? t.surfaceRaised : t.surface },
                ]}>
                <Text variant="title">{code[i] ?? ''}</Text>
              </View>
            );
          })}
        </View>
        <TextInput
          editable={!loading && !resending}
          value={code}
          onChangeText={(v) => {
            const digits = v.replace(/\D/g, '').slice(0, LENGTH);
            setCode(digits);
            if (error) setError(null);
            if (digits.length === LENGTH) void verify(digits);
          }}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          autoFocus
          accessibilityLabel="Verification code"
          accessibilityHint={error ?? `Enter the ${LENGTH}-digit code we sent by SMS`}
          caretHidden
          style={styles.hidden}
        />
      </View>
      {error ? (
        <View style={styles.error} accessibilityLiveRegion="polite">
          <Icon name="alert-circle" size={16} color={t.dangerText} />
          <Text variant="label" style={{ flex: 1 }} color={t.dangerText}>{error}</Text>
        </View>
      ) : null}

      <Button title="Verify" size="lg" loading={loading} disabled={resending || code.length !== LENGTH} onPress={() => verify()} />
      <View style={styles.resend}>
        <Text muted>{"Didn't get it?"}</Text>
        {wait > 0 ? (
          <Text variant="label" subtle>Resend in 0:{String(wait).padStart(2, '0')}</Text>
        ) : (
          <Pressable disabled={loading || resending} onPress={resend} hitSlop={8} accessibilityRole="button">
            <Text variant="label" color={t.brandText}>{resending ? 'Sending…' : 'Resend code'}</Text>
          </Pressable>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  boxesWrap: { position: 'relative', marginTop: spacing.sm },
  boxes: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  box: { flex: 1, aspectRatio: 0.85, maxWidth: 56, borderWidth: 1.5, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  hidden: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.02, color: 'transparent' },
  error: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  resend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
});
