import { useEffect, useState, useCallback } from 'react';
import { Platform } from 'react-native';
import { useAppConfig } from '../app-config/use-app-config';
import {
  APP_ICONS,
  getActiveAppIcon,
  setAppIcon,
  syncCampaignAppIcon,
  type AppIconId,
} from './app-icon';

export function useActiveAppIcon() {
  const [activeIcon, setActiveIcon] = useState<AppIconId>('default');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void getActiveAppIcon().then((icon) => {
      if (mounted) {
        setActiveIcon(icon);
        setLoading(false);
      }
    }).catch(() => {
      if (mounted) setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const changeIcon = useCallback(
    async (iconId: AppIconId | null) => {
      setLoading(true);
      try {
        const success = await setAppIcon(iconId);
        if (success) setActiveIcon(iconId ?? 'default');
        return success;
      } catch {
        return false;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  return {
    activeIcon,
    loading,
    changeIcon,
    availableIcons: APP_ICONS,
  };
}

/**
 * Campaigns are Android-only. On iOS changing the icon is a user action in Settings.
 */
export function AppIconSyncEffect() {
  const { data } = useAppConfig();

  useEffect(() => {
    if (Platform.OS === 'android' && typeof data?.campaignIcon === 'string') {
      void syncCampaignAppIcon(data.campaignIcon).catch(() => undefined);
    }
  }, [data?.campaignIcon]);

  return null;
}
