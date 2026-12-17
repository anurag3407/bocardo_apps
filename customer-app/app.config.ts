import { existsSync } from 'node:fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withAppBuildGradle, withInfoPlist } from 'expo/config-plugins';

/**
 * Native config. Firebase files are per-environment and git-ignored:
 *   GOOGLE_SERVICES_JSON / GOOGLE_SERVICE_INFO_PLIST point at them (EAS file secrets in CI).
 */
const androidFirebase = process.env.GOOGLE_SERVICES_JSON ?? './firebase/google-services.json';
const iosFirebase = process.env.GOOGLE_SERVICE_INFO_PLIST ?? './firebase/GoogleService-Info.plist';

const profile = process.env.EAS_BUILD_PROFILE;
const isRelease = profile ? !['development', 'simulator'].includes(profile) : process.env.NODE_ENV === 'production';
const analytics = Boolean(process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim());
const diagnostics = Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN?.trim());

// Mirror the actual binary's enabled collectors. Re-audit the archive and partner SDKs before submission.
function collected(type: string, purpose: 'app' | 'analytics' | 'both' = 'app') {
  return {
    NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataType' + type,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: [
      ...(purpose !== 'analytics' ? ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] : []),
      ...(purpose !== 'app' ? ['NSPrivacyCollectedDataTypePurposeAnalytics'] : []),
    ],
  };
}

const microphone = 'Bocardo uses the microphone for in-app calls with your delivery partner and the restaurant.';
const foregroundLocation = 'Bocardo uses your location to find nearby restaurants and set your delivery pin.';

assertReleaseEnv();

export default ({ config }: ConfigContext): ExpoConfig =>
  withIosPolicy(wrapReleaseSigning({
    ...config,
  name: 'Bocardo',
  slug: 'bocardo-customer',
  version: '0.0.16',
  orientation: 'portrait',
  icon: './assets/images/brand-icon.png',
  scheme: 'bocardo-customer',
  userInterfaceStyle: 'automatic',
  platforms: ['ios', 'android'],
  runtimeVersion: {
    policy: 'appVersion',
  },
  updates: {
    url: 'https://u.expo.dev/bd130160-9ce6-4c97-9e52-7afe0267788a',
  },
  ios: {
    deploymentTarget: '16.4',
    bundleIdentifier: 'app.bocardo.customer',
    // a missing file breaks config evaluation for every platform, so only reference it when present
    ...(existsSync(iosFirebase) ? { googleServicesFile: iosFirebase } : {}),
    // App Attest for Firebase App Check (OTP abuse protection)
    entitlements: { 'com.apple.developer.devicecheck.appattest-environment': isRelease ? 'production' : 'development' },
    infoPlist: {
      // Firebase Phone Auth uses silent APNs + background fetch, with reCAPTCHA as fallback.
      UIBackgroundModes: ['remote-notification', 'fetch', 'audio'],
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription: foregroundLocation,
      NSMicrophoneUsageDescription: microphone,
      // Razorpay iOS UPI app discovery. These are query schemes, not inbound URL handlers.
      LSApplicationQueriesSchemes: ['tez', 'phonepe', 'paytmmp'],
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
          NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
          NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
        },
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
          NSPrivacyAccessedAPITypeReasons: ['E174.1'],
        },
      ],
      NSPrivacyCollectedDataTypes: [
        collected('PreciseLocation'),
        collected('CoarseLocation', analytics ? 'both' : 'app'),
        collected('PhoneNumber'),
        collected('Name'),
        collected('PhysicalAddress'),
        collected('PaymentInfo'),
        collected('CustomerSupport'),
        collected('PurchaseHistory', analytics ? 'both' : 'app'),
        collected('OtherUserContent'),
        collected('DeviceID', analytics ? 'both' : 'app'),
        collected('UserID', analytics ? 'both' : 'app'),
        ...(analytics ? [collected('ProductInteraction', 'analytics')] : []),
        ...(diagnostics ? [collected('CrashData'), collected('PerformanceData'), collected('OtherDiagnosticData')] : []),
      ],
    },
  },
  android: {
    package: 'app.bocardo.customer',
    config: { googleMaps: { apiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '' } },
    versionCode: 16,
    ...(existsSync(androidFirebase) ? { googleServicesFile: androidFirebase } : {}),
    // keeps the Supabase session (SQLite) out of adb / cloud backups
    allowBackup: false,
    adaptiveIcon: {
      backgroundColor: '#0BDCFC',
      // The 244px mark stays entirely inside Android’s 264px safe zone on a 432px canvas.
      foregroundImage: './assets/images/brand-adaptive.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    permissions: ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'POST_NOTIFICATIONS', 'VIBRATE', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS'],
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      // calls are audio-only; the WebRTC plugin would otherwise request the camera
      'android.permission.CAMERA',
    ],
  },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { backgroundColor: '#0BDCFC', image: './assets/images/brand-mark.png', imageWidth: 148 }],
    'expo-sqlite',
    ['expo-location', {
      locationWhenInUsePermission: foregroundLocation,
      locationAlwaysAndWhenInUsePermission: false,
      locationAlwaysPermission: false,
      motionUsagePermission: false,
      locationFullAccuracyPermission: false,
    }],
    // without a monochrome small icon Android renders the launcher icon as a white square
    ['expo-notifications', { mode: isRelease ? 'production' : 'development', enableBackgroundRemoteNotifications: true, color: '#0596D1', icon: './assets/images/android-icon-monochrome.png' }],
    ['@config-plugins/react-native-webrtc', { microphonePermission: microphone }],
    '@react-native-firebase/app',
    '@react-native-firebase/auth',
    '@react-native-firebase/messaging',
    '@react-native-firebase/app-check',
    // Crash reporting. Source maps + native symbols upload only when SENTRY_AUTH_TOKEN is set (CI);
    // set SENTRY_DISABLE_AUTO_UPLOAD=true to build without it.
    ['@sentry/react-native/expo', { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT ?? 'bocardo-customer', url: process.env.SENTRY_URL ?? 'https://sentry.io/' }],
    'expo-localization',
    [
      'expo-build-properties',
      {
        ios: { useFrameworks: 'static' },
        android: {
          kotlinVersion: '2.4.0',
          minSdkVersion: 24,
          ...sideloadApkOptions(),
          extraProguardRules: [
            // WorkManager (pulled in by Firebase / expo-notifications) opens its Room database at process
            // start, and Room creates the generated *_Impl class by reflection. Without this rule R8 strips
            // that constructor and the release APK crashes before any JS runs:
            //   Failed to create an instance of class androidx.work.impl.WorkDatabase
            // The customer app used to get this rule only by accident, from expo-updates.
            '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
            '-keep class * extends androidx.work.ListenableWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }',
            '-keepattributes *Annotation*',
            '-dontwarn com.razorpay.**',
            '-keep class com.razorpay.** { *; }',
            '-optimizations !method/inlining/',
            '-keepclasseswithmembers class * { public void onPaymentCheck(...); public void onPaymentSuccess(...); public void onPaymentError(...); }',
            '-keep class org.webrtc.** { *; }',
            '-dontwarn org.webrtc.**',
          ].join('\n'),
        },
      },
    ],
    [
      '@mozzius/expo-dynamic-app-icon',
      {
        diwali: {
          ios: './assets/images/icons/icon-diwali.png',
          android: './assets/images/icons/icon-diwali.png',
          prerendered: true,
        },
        midnight: {
          ios: './assets/images/icons/icon-midnight.png',
          android: './assets/images/icons/icon-midnight.png',
          prerendered: true,
        },
        gold: {
          ios: './assets/images/icons/icon-gold.png',
          android: './assets/images/icons/icon-gold.png',
          prerendered: true,
        },
      },
    ],
  ],
  experiments: { typedRoutes: false, reactCompiler: true },
  extra: { eas: { projectId: 'bd130160-9ce6-4c97-9e52-7afe0267788a' } },
}));

// This mod runs last, after the Expo and WebRTC plug-ins have populated the plist.
function withIosPolicy(cfg: ExpoConfig): ExpoConfig {
  return withInfoPlist(cfg, (mod) => {
    const plist = mod.modResults;
    // The audio-only WebRTC plug-in injects a generic camera prompt even without video.
    delete plist.NSCameraUsageDescription;
    if (isRelease) {
      // Without this callback Firebase phone login fails whenever silent APNs is unavailable.
      const schemes = plist.CFBundleURLTypes?.flatMap((entry) => entry.CFBundleURLSchemes) ?? [];
      if (!schemes.some((scheme) => /^app-\d+-\d+-ios-[a-z0-9]+$/i.test(scheme))) {
        throw new Error('Missing Firebase phone-auth callback. Check the iOS GoogleService-Info.plist and Auth plug-in.');
      }
      plist.NSAppTransportSecurity = { NSAllowsArbitraryLoads: false };
      delete plist.NSLocalNetworkUsageDescription;
      delete plist.NSBonjourServices;
    }
    return mod;
  });
}

function wrapReleaseSigning(cfg: ExpoConfig): ExpoConfig {
  return withAppBuildGradle(cfg, (mod) => {
    const contents = mod.modResults.contents;
    if (contents.includes('ANDROID_KEYSTORE_PATH')) return mod;
    const releaseBlock = `
        release {
            if (System.getenv('ANDROID_KEYSTORE_PATH')) {
                storeFile file(System.getenv('ANDROID_KEYSTORE_PATH'))
                storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')
                keyAlias System.getenv('ANDROID_KEY_ALIAS')
                keyPassword System.getenv('ANDROID_KEY_PASSWORD') ?: System.getenv('ANDROID_KEYSTORE_PASSWORD')
            } else {
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }`;
    mod.modResults.contents = contents
      .replace(/(signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\n\s*\})/, `$1${releaseBlock}`)
      .replace(/(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/, '$1signingConfig signingConfigs.release');
    return mod;
  });
}

/**
 * Sideloaded APKs (GitHub releases, EAS preview) are downloaded in full on every update, so they
 * ship only real-phone ABIs and compress native libraries (~194 MB universal → a fraction of that).
 * x86/x86_64 exist only for emulators. AAB builds keep the defaults: Play splits per device itself,
 * and uncompressed libs install faster there. The JS bundle stays uncompressed (mmap'd at startup).
 */
function sideloadApkOptions() {
  const apk = process.env.ANDROID_APK_RELEASE === '1' || process.env.EAS_BUILD_PROFILE === 'preview';
  return apk ? { buildArchs: ['arm64-v8a', 'armeabi-v7a'], useLegacyPackaging: true } : {};
}

/** Never print configured endpoints or keys in validation errors. */
function assertReleaseEnv() {
  const target = process.env.EAS_BUILD_PLATFORM;
  const sideload = process.env.ANDROID_APK_RELEASE === '1';
  if (!sideload && (!isRelease || (!profile && !target))) return;
  const buildName = profile || 'release';
  const endpoints = {
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_WEB_URL: process.env.EXPO_PUBLIC_WEB_URL,
    EXPO_PUBLIC_POSTHOG_HOST: process.env.EXPO_PUBLIC_POSTHOG_HOST,
    EXPO_PUBLIC_APK_BASE_URL: process.env.EXPO_PUBLIC_APK_BASE_URL,
  };
  const required = {
    EXPO_PUBLIC_API_URL: endpoints.EXPO_PUBLIC_API_URL,
    EXPO_PUBLIC_SUPABASE_URL: endpoints.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    ...(target === 'android' || sideload ? { EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY } : {}),
  };
  const missing = Object.entries(required).filter(([, value]) => !value?.trim()).map(([name]) => name);
  if (missing.length) throw new Error('[' + buildName + '] Missing build settings: ' + missing.join(', '));
  if (process.env.EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN?.trim()) {
    throw new Error('Remove EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN before making a release.');
  }
  for (const [name, value] of Object.entries(endpoints)) {
    if (!value) continue;
    // URL() accepts whitespace, credentials and backslashes; no production endpoint needs them.
    const url = URL.canParse(value) ? new URL(value) : null;
    if (
      !url || !/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^?#]*)?$/i.test(value) ||
      /[\s\\@?#]/.test(value) || url.username || url.password ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(url.hostname) ||
      /\.(?:localhost|local)$/.test(url.hostname)
    ) throw new Error('[' + buildName + '] ' + name + ' must use a public HTTPS endpoint without credentials, query, or fragment.');
  }
  if (target === 'ios') {
    if (!existsSync(iosFirebase)) {
      throw new Error('[' + buildName + '] Set GOOGLE_SERVICE_INFO_PLIST to the Firebase iOS file matching this app.');
    }
    const storeId = process.env.EXPO_PUBLIC_IOS_APP_STORE_ID;
    if (storeId && !/^[1-9]\d{8,10}$/.test(storeId)) {
      throw new Error('EXPO_PUBLIC_IOS_APP_STORE_ID must be this app’s numeric Apple ID, or unset until available.');
    }
  }
}
