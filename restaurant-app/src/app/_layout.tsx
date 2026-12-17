import { initTelemetry, ConsentSheet, Sentry, TelemetryEffects } from '@/core/telemetry';
import '@/core/notifications/push';
import { QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorMode, useTheme } from '@/ui';
import { startSessionSync, useSession } from '@/core/auth/session-store';
import { queryClient } from '@/core/query/query-client';
import { ForceUpdateGate } from '@/features/shell/ForceUpdateGate';
import { SignedInEffects } from '@/features/shell/SignedInEffects';
import { CallLayer } from '@/features/calls/CallLayer';
import { OrderAlarmLayer } from '@/features/orders/OrderAlarmLayer';

initTelemetry();
SplashScreen.preventAutoHideAsync();
startSessionSync();

export default Sentry.wrap(RootLayout);

function RootLayout() {
  const scheme = useColorMode();
  const t = useTheme();
  const { status, roles } = useSession();

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
  }, [status]);

  if (status === 'loading') return null;
  const signedIn = status === 'signedIn';
  const isPartner = roles.includes('restaurant');

  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <ThemeProvider value={navigationTheme(scheme === 'dark' ? DarkTheme : DefaultTheme, t)}>
        <TelemetryEffects />
        <ForceUpdateGate>
          {signedIn ? <SignedInEffects /> : null}
          {signedIn && isPartner ? <OrderAlarmLayer /> : null}
          {signedIn ? <CallLayer /> : null}
          <Stack
            screenOptions={{
              headerBackButtonDisplayMode: 'minimal',
              headerShadowVisible: false,
              headerTintColor: t.text,
              headerTitleStyle: { fontWeight: '700', fontSize: 17 },
              headerStyle: { backgroundColor: t.background },
            }}>
            <Stack.Protected guard={signedIn && isPartner}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="order/[id]" options={{ title: 'Order' }} />
              <Stack.Screen name="menu/item" options={{ title: 'Item', presentation: 'modal' }} />
              <Stack.Screen name="history" options={{ title: 'Order history' }} />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && !isPartner}>
              <Stack.Screen name="(onboarding)" options={{ headerShown: false }} />
            </Stack.Protected>
            {/* partners reopen it to edit and resubmit; applicants use it before approval. A screen
                may only be declared once, so it sits under the shared guard. */}
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="onboarding" options={{ headerShown: false }} />
            </Stack.Protected>
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="support/new" options={{ title: 'Support', presentation: 'modal' }} />
            </Stack.Protected>
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="(auth)" options={{ headerShown: false }} />
            </Stack.Protected>
          </Stack>
        </ForceUpdateGate>
        <ConsentSheet />
      </ThemeProvider>
    </QueryClientProvider>
  );
}

/** Native headers, tab bar and screen backgrounds follow the Bocardo palette. */
function navigationTheme(base: typeof DefaultTheme, t: ReturnType<typeof useTheme>): typeof DefaultTheme {
  return { ...base, colors: { ...base.colors, primary: t.brand, background: t.background, card: t.background, text: t.text, border: t.border } };
}
