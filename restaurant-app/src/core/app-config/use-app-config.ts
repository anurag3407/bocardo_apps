import { nativeApplicationVersion } from 'expo-application';
import { Platform } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { httpClient } from '../api/http-client';
import { env } from '../config/env';
import type { AppConfigDto as AppConfig } from '../api/generated/model/appConfigDto';

const isVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);

export function isOlder(current: string, target: string): boolean {
  if (!isVersion(current) || !isVersion(target)) return false;
  const a = current.split('.').map(Number);
  const b = target.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

// Only the installed build decides which publisher can supply an update.
function androidDownload(data: AppConfig, version: string) {
  const file = '/bocardo-' + env.app + '-' + version + '.apk';
  const bases = [env.apiUrl.replace(/\/$/, '') + '/releases', process.env.EXPO_PUBLIC_APK_BASE_URL];
  for (const base of bases) {
    if (!base || !/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9._~-]+)*\/?$/i.test(base)) continue;
    const url = base.replace(/\/$/, '') + file;
    if (data.apkUrl === url) return url;
  }
  return null;
}

/** An Android release must never block an iPhone, even when it has a higher version floor. */
export function resolveUpdate(platform: string, current: string | null, data?: AppConfig) {
  const none = { latestVersion: null, updateUrl: null, releaseNotes: null, updateAvailable: false, updateRequired: false };
  const release = platform === 'ios' ? data?.iosRelease : platform === 'android' ? data : null;
  const latest = release?.latestVersion;
  const minimum = release?.minVersion ?? '0.0.0';
  if (!data || !release || !isVersion(current) || !isVersion(latest) || !isVersion(minimum)) return none;
  if (!isOlder(current, latest) || isOlder(latest, minimum)) return none;

  const storeId = process.env.EXPO_PUBLIC_IOS_APP_STORE_ID;
  const updateUrl = platform === 'ios'
    ? storeId && /^[1-9]\d{8,10}$/.test(storeId) ? 'https://apps.apple.com/app/id' + storeId : null
    : androidDownload(data, latest);
  if (!updateUrl) return none;
  return {
    latestVersion: latest,
    updateUrl,
    releaseNotes: typeof release.releaseNotes === 'string' ? release.releaseNotes.trim().slice(0, 500) : null,
    updateAvailable: true,
    updateRequired: isOlder(current, minimum),
  };
}

/** Compare the installed native version, not the version of a downloaded JS update. */
export function useAppConfig() {
  const query = useQuery({
    queryKey: ['app-config', env.app],
    queryFn: () => httpClient<AppConfig>('/app-config/' + env.app),
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: true,
  });

  return {
    ...query,
    currentVersion: nativeApplicationVersion,
    ...resolveUpdate(Platform.OS, nativeApplicationVersion, query.data),
  };
}
