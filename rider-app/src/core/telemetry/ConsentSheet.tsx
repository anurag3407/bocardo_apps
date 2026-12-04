import { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { env } from '@/core/config/env';
import { Button, Icon, IconBadge, Row, Text, Toggle, radius, spacing, useTheme } from '@/ui';
import { needsConsentPrompt, useConsent } from './consent-store';

/**
 * First-launch privacy prompt (and again after a policy change). "Essential only" is a full,
 * equally prominent choice: nothing in the app depends on saying yes.
 */
export function ConsentSheet() {
  const t = useTheme();
  const show = useConsent(needsConsentPrompt);
  const decide = useConsent((s) => s.decide);
  const [details, setDetails] = useState(false);
  const [analytics, setAnalytics] = useState(true);

  if (!show) return null;
  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent onRequestClose={() => decide(false)}>
      <View style={[styles.backdrop, { backgroundColor: t.overlay }]}>
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.background }]}>
          <ScrollView contentContainerStyle={{ gap: spacing.lg }} bounces={false}>
            <Row gap={spacing.md}>
              <IconBadge name="shield-checkmark" color={t.brandText} background={t.brandSoft} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="title" style={{ fontSize: 20 }}>Your privacy, your choice</Text>
                <Text variant="caption" muted>You can change this any time in Settings → Privacy &amp; data</Text>
              </View>
            </Row>
            <Text variant="body" muted>
              Can we collect anonymous usage data (which screens you open and what you tap) to make Bocardo better? We never use your phone
              number, name or address for this, and we never sell your data.
            </Text>

            {details ? (
              <View style={{ gap: spacing.sm }}>
                <Choice
                  icon="lock-closed"
                  title="Essential"
                  body="Running the app, your orders and anonymous crash reports. Always on."
                  right={<Toggle value disabled onValueChange={() => undefined} accessibilityLabel="Essential, always on" />}
                />
                <Choice
                  icon="analytics"
                  title="Usage analytics"
                  body="How the app is used (PostHog), and your account id on crash reports so support can help you."
                  right={<Toggle value={analytics} onValueChange={setAnalytics} accessibilityLabel="Usage analytics" />}
                />
              </View>
            ) : null}

            <View style={{ gap: spacing.sm }}>
              {details ? (
                <Button title="Save choices" onPress={() => decide(analytics)} />
              ) : (
                <Button title="Allow" onPress={() => decide(true)} />
              )}
              <Button title="Essential only" kind="outline" onPress={() => decide(false)} />
              <Row justify="space-between" style={{ paddingTop: spacing.xs }}>
                {!details ? (
                  <Pressable onPress={() => setDetails(true)} accessibilityRole="button" hitSlop={8}>
                    <Text variant="label" color={t.brandText}>Choose what to share</Text>
                  </Pressable>
                ) : <View />}
                <Pressable onPress={() => void Linking.openURL(`${env.webUrl}/privacy`)} accessibilityRole="link" hitSlop={8}>
                  <Row gap={4}>
                    <Text variant="label" color={t.brandText}>Privacy policy</Text>
                    <Icon name="open-outline" size={14} color={t.brandText} />
                  </Row>
                </Pressable>
              </Row>
            </View>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function Choice({ icon, title, body, right }: { icon: 'lock-closed' | 'analytics'; title: string; body: string; right: React.ReactNode }) {
  const t = useTheme();
  return (
    <Row gap={spacing.md} style={[styles.choice, { borderColor: t.border, backgroundColor: t.surfaceRaised }]}>
      <Icon name={icon} size={20} color={t.textMuted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="subheading">{title}</Text>
        <Text variant="caption" muted>{body}</Text>
      </View>
      {right}
    </Row>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.xl, paddingBottom: spacing.lg, maxHeight: '90%' },
  choice: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md },
});
