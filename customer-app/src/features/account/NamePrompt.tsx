import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getUsersMeQueryKey, useUsersMe, usersUpdate } from '@/core/api/generated/users/users';
import { kv } from '@/core/storage/kv';
import { Button, Input, radius, spacing, Text, useTheme } from '@/ui';

const SKIP_KEY = 'name_prompt_skipped';

/**
 * First-run welcome: phone sign-up creates the account without a name, so ask once.
 * Riders and restaurants see only the first name ("Asha · Customer"), never the number.
 */
export function NamePrompt() {
  const t = useTheme();
  const qc = useQueryClient();
  const me = useUsersMe({ query: { staleTime: 10 * 60_000 } });
  const [skipped, setSkipped] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void kv.getItem(SKIP_KEY).then((v) => setSkipped(v === '1'));
  }, []);

  const visible = skipped === false && !!me.data && !me.data.fullName?.trim();

  const skip = () => {
    setSkipped(true);
    void kv.setItem(SKIP_KEY, '1');
  };

  const save = async () => {
    const value = name.trim();
    if (value.length < 2) return;
    setSaving(true);
    try {
      await usersUpdate({ fullName: value });
      await qc.invalidateQueries({ queryKey: getUsersMeQueryKey() });
    } catch (e) {
      Alert.alert('Could not save', errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={skip} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.backdrop, { backgroundColor: t.overlay }]}>
        <Pressable style={{ flex: 1 }} onPress={skip} accessibilityLabel="Skip for now" />
        <View style={[styles.sheet, { backgroundColor: t.background }]}>
          <Text style={{ fontSize: 44 }} accessible={false}>👋</Text>
          <View style={{ gap: spacing.xs }}>
            <Text variant="title">Welcome to Bocardo!</Text>
            <Text muted>What should we call you? Your delivery partner sees only your first name — never your number.</Text>
          </View>
          <Input label="Your name" value={name} onChangeText={setName} placeholder="e.g. Asha Verma" autoFocus autoCapitalize="words" returnKeyType="done" onSubmitEditing={save} maxLength={60} />
          <Button title="Continue" size="lg" loading={saving} disabled={name.trim().length < 2} onPress={save} />
          <Button title="Skip for now" kind="ghost" onPress={skip} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: spacing.xl, gap: spacing.lg },
});
