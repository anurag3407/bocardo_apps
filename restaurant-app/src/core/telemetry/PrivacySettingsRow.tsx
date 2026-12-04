import { SettingsRow, Toggle } from '@/ui';
import { useConsent } from './consent-store';

/** "Usage analytics" switch for the settings screen; withdrawing is as easy as giving consent. */
export function PrivacySettingsRow() {
  const analytics = useConsent((s) => s.analytics === true);
  const decide = useConsent((s) => s.decide);
  return (
    <SettingsRow
      icon="shield-checkmark-outline"
      title="Usage analytics"
      subtitle="Share anonymous usage data to help improve Bocardo"
      right={<Toggle value={analytics} onValueChange={decide} accessibilityLabel="Usage analytics" />}
    />
  );
}
