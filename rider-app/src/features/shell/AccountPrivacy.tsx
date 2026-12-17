import { useRef, useState } from 'react';
import { Alert, Linking } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { usersDeleteAccount } from '@/core/api/generated/users/users';
import { signOut } from '@/core/auth/auth-actions';
import { useSession } from '@/core/auth/session-store';
import { env } from '@/core/config/env';
import { PrivacySettingsRow } from '@/core/telemetry';
import { SettingsGroup, SettingsRow } from '@/ui';

/** Reachable for every authenticated account, including incomplete and rejected applications. */
export function AccountPrivacy({ blocked }: { blocked?: string }) {
  const owner = useSession((state) => state.session?.user?.id);
  const lock = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const confirm = () => {
    if (lock.current) return;
    if (blocked) return Alert.alert('Before deleting your account', blocked);
    if (!owner) return Alert.alert('Sign in again', 'Your session is no longer available.');
    Alert.alert(
      'Delete your Bocardo account?',
      'This cannot be undone. You’ll lose sign-in across all Bocardo apps and your saved details will be removed. Outlets you own alone will close. Active orders and deliveries must finish first. Order and payment records may be retained.',
      [
        { text: 'Keep account', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            if (lock.current || useSession.getState().session?.user?.id !== owner) return;
            lock.current = true;
            setDeleting(true);
            try {
              await usersDeleteAccount();
              if (useSession.getState().session?.user?.id === owner) await signOut();
            } catch (e) {
              Alert.alert('Could not confirm deletion', errorMessage(e));
            } finally {
              lock.current = false;
              setDeleting(false);
            }
          },
        },
      ],
    );
  };

  return (
    <SettingsGroup title="Privacy & data">
      <PrivacySettingsRow />
      <SettingsRow icon="shield-checkmark-outline" title="Privacy policy"
        onPress={() => void Linking.openURL(env.webUrl + '/privacy').catch(() => Alert.alert('Could not open the privacy policy', 'Try again in your browser: ' + env.webUrl + '/privacy'))} />
      <SettingsRow icon="trash-outline" title={deleting ? 'Deleting account…' : 'Delete account'} destructive chevron={false} onPress={confirm} />
    </SettingsGroup>
  );
}
