import { useState, type ReactNode } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppConfig } from '@/core/app-config/use-app-config';
import { Button, EmptyState, Icon, IconButton, Screen, spacing, Text, useTheme } from '@/ui';

function openUpdate(url: string) {
  void Linking.openURL(url).catch(() => {
    Alert.alert('Could not open the update', 'Check your connection and try again.');
  });
}

/** Only block if a validated update for this platform exists. */
export function ForceUpdateGate({ children }: { children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [dismissed, setDismissed] = useState(false);
  const { updateRequired, updateAvailable, latestVersion, updateUrl, releaseNotes } = useAppConfig();

  if (updateRequired && updateUrl) {
    const versionHint = latestVersion ? `Version ${latestVersion} is required to continue.` : 'A newer version of Bocardo Partner is available.';
    const message = releaseNotes ? `${versionHint}\n\n${releaseNotes}` : `${versionHint} Please update to continue.`;
    return (
      <Screen>
        <EmptyState icon="rocket-outline" title="Update required" message={message} action={{ label: 'Update now', onPress: () => openUpdate(updateUrl) }} />
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {updateAvailable && updateUrl && !dismissed ? (
        <View style={[styles.banner, { paddingTop: Math.max(insets.top, spacing.sm) + spacing.xs, backgroundColor: t.brandSoft, borderBottomColor: t.border }]}>
          <Icon name="cloud-download-outline" size={20} color={t.brandText} />
          <View style={{ flex: 1, gap: 1 }}>
            <Text variant="subheading" numberOfLines={1}>Update v{latestVersion} available</Text>
            <Text variant="caption" muted numberOfLines={1}>{releaseNotes || 'Get the latest version of the app.'}</Text>
          </View>
          <Button title="Update" size="sm" onPress={() => openUpdate(updateUrl)} />
          <IconButton name="close" label="Dismiss update" size={44} onPress={() => setDismissed(true)} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
  },
});
