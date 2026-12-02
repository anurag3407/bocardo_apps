import { useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { getUsersMeQueryKey, useUsersMe, usersDeleteAccount, usersUpdate } from '@/core/api/generated/users/users';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { signOut } from '@/core/auth/auth-actions';
import { env } from '@/core/config/env';
import { Button, Card, Divider, Gradient, Icon, IconButton, Input, ListItem, Logo, radius, Row, Screen, spacing, Text, useTheme, type IconName } from '@/ui';

export function AccountScreen() {
  const t = useTheme();
  const me = useUsersMe();
  const config = useAppConfig();
  const qc = useQueryClient();
  const [name, setName] = useState<string | null>(null);

  const saveName = async () => {
    if (!name?.trim()) return;
    try {
      await usersUpdate({ fullName: name.trim() });
      await qc.invalidateQueries({ queryKey: getUsersMeQueryKey() });
      setName(null);
    } catch (e) {
      Alert.alert('Could not save', errorMessage(e));
    }
  };

  const deleteAccount = () =>
    Alert.alert('Delete account?', 'Your personal data will be erased. Order records are kept for legal reasons.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await usersDeleteAccount();
            await signOut();
          } catch (e) {
            Alert.alert('Could not delete', errorMessage(e));
          }
        },
      },
    ]);

  const displayName = me.data?.fullName || 'Hungry human';
  const initial = displayName.trim()[0]?.toUpperCase() ?? 'B';

  return (
    <Screen scroll tone="surface" title="Account">
      <Gradient name="hero" style={[styles.profile, styles.profileCard]}>
        <View style={[styles.avatar, { backgroundColor: t.surfaceRaised }]}>
          <Text variant="title" color={t.ink}>{initial}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          {name === null ? (
            <>
              <Text variant="heading" color="#FFFFFF" numberOfLines={1}>{displayName}</Text>
              <Text color="#FFFFFF" style={{ opacity: 0.85 }}>{me.data?.phone ? `+${me.data.phone}` : ''}</Text>
            </>
          ) : (
            <Input value={name} onChangeText={setName} placeholder="Your name" autoFocus onSubmitEditing={saveName} returnKeyType="done" />
          )}
        </View>
        {name === null ? (
          <IconButton name="pencil" label="Edit name" onPress={() => setName(me.data?.fullName ?? '')} background="rgba(255,255,255,0.22)" color="#FFFFFF" />
        ) : null}
      </Gradient>
      {name !== null ? (
        <Row>
          <Button title="Cancel" kind="ghost" onPress={() => setName(null)} style={{ flex: 1 }} />
          <Button title="Save name" onPress={saveName} style={{ flex: 1 }} />
        </Row>
      ) : null}

      <View style={styles.tiles}>
        <Tile icon="receipt" label="Your orders" hint="Track & reorder" bg={t.skySoft} fg={t.brandText} onPress={() => router.navigate('/orders')} />
        <Tile icon="location" label="Addresses" hint="Home, work…" bg={t.limeSoft} fg={t.successText} onPress={() => router.push('/addresses')} />
        <Tile icon="chatbubble-ellipses" label="Help" hint={config.data?.supportPhone ? `Call ${config.data.supportPhone}` : 'Talk to us'} bg={t.peachSoft} fg={t.accentText} onPress={() => router.push('/support/new')} />
        <Tile icon="color-palette" label="App icon" hint="Diwali, Gold…" bg={t.grapeSoft} fg={t.grape} onPress={() => router.push('/settings/icon')} />
      </View>

      <Card padded={false} style={styles.group}>
        <ListItem icon="shield-checkmark-outline" title="Privacy Policy" onPress={() => Linking.openURL(`${env.webUrl}/privacy`)} />
        <Divider inset={48} />
        <ListItem icon="document-text-outline" title="Terms of Service" onPress={() => Linking.openURL(`${env.webUrl}/terms`)} />
      </Card>

      <Card padded={false} style={styles.group}>
        {config.updateAvailable && config.apkUrl ? (
          <>
            <ListItem
              icon="cloud-download-outline"
              title={`Update to v${config.latestVersion}`}
              subtitle={config.releaseNotes ?? 'Tap to download the latest APK'}
              onPress={() => void Linking.openURL(config.apkUrl!)}
            />
            <Divider inset={48} />
          </>
        ) : null}
        <ListItem icon="log-out-outline" title="Sign out" chevron={false} onPress={() => { qc.clear(); void signOut(); }} />
        <Divider inset={48} />
        <ListItem icon="trash-outline" title="Delete account" destructive chevron={false} onPress={deleteAccount} />
      </Card>

      <View style={{ alignItems: 'center', gap: spacing.xs, marginTop: spacing.md, opacity: 0.8 }}>
        <Logo size={28} />
        <Text variant="caption" subtle>Bocardo v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </View>
    </Screen>
  );
}

function Tile({ icon, label, hint, bg, fg, onPress }: { icon: IconName; label: string; hint: string; bg: string; fg: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.tile, { backgroundColor: bg, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <Icon name={icon} size={24} color={fg} />
      <View style={{ gap: 1 }}>
        <Text variant="subheading" style={{ fontWeight: '800' }}>{label}</Text>
        <Text variant="caption" muted numberOfLines={1}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  profileCard: { borderRadius: radius.xl, padding: spacing.lg },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, minHeight: 104, justifyContent: 'space-between' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  group: { paddingHorizontal: spacing.lg, borderRadius: radius.lg },
});
