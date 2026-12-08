import { existsSync } from 'node:fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withAppBuildGradle } from 'expo/config-plugins';

/**
 * Native config. Firebase files are per-environment and git-ignored:
 *   GOOGLE_SERVICES_JSON / GOOGLE_SERVICE_INFO_PLIST point at them (EAS file secrets in CI).
 */
const androidFirebase = process.env.GOOGLE_SERVICES_JSON ?? './firebase/google-services.json';
const iosFirebase = process.env.GOOGLE_SERVICE_INFO_PLIST ?? './firebase/GoogleService-Info.plist';

assertReleaseEnv();

export default ({ config }: ConfigContext): ExpoConfig =>
  wrapReleaseSigning({
    ...config,
  name: 'Bocardo',
  slug: 'bocardo-customer',
  version: '0.0.13',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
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
    bundleIdentifier: 'app.bocardo.customer',
    // a missing file breaks config evaluation for every platform, so only reference it when present
    ...(existsSync(iosFirebase) ? { googleServicesFile: iosFirebase } : {}),
    // App Attest for Firebase App Check (OTP abuse protection)
    entitlements: { 'com.apple.developer.devicecheck.appattest-environment': 'production' },
    infoPlist: {
      UIBackgroundModes: ['remote-notification', 'audio'],
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription: 'Bocardo uses your location to discover nearby restaurants and deliver food to your address.',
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
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePreciseLocation',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeCoarseLocation',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePhoneNumber',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeName',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePhysicalAddress',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePaymentInfo',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeDeviceID',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
        {
          NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID',
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
        },
      ],
    },
  },
  android: {
    package: 'app.bocardo.customer',
    config: { googleMaps: { apiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '' } },
    versionCode: 13,
    ...(existsSync(androidFirebase) ? { googleServicesFile: androidFirebase } : {}),
    // keeps the Supabase session (SQLite) out of adb / cloud backups
    allowBackup: false,
    adaptiveIcon: {
      backgroundColor: '#6CDCF9',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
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
    ['expo-splash-screen', { backgroundColor: '#6CDCF9', image: './assets/images/splash-icon.png', imageWidth: 180 }],
    'expo-sqlite',
    ['expo-location', { locationWhenInUsePermission: 'Bocardo uses your location to show restaurants that deliver to you.' }],
    // without a monochrome small icon Android renders the launcher icon as a white square
    ['expo-notifications', { color: '#0596D1', icon: './assets/images/android-icon-monochrome.png' }],
    ['@config-plugins/react-native-webrtc', { microphonePermission: 'Bocardo uses the microphone for in-app calls with your delivery partner and the restaurant. Your number is never shared.' }],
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
});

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

/**
 * EXPO_PUBLIC_* values are inlined into the JS bundle at build time and .env is git-ignored
 * (never uploaded to EAS), so a release build without them silently ships pointing at localhost.
 * Fail the build instead of the app.
 */
function assertReleaseEnv() {
  const profile = process.env.EAS_BUILD_PROFILE;
  if (!profile || profile === 'development') return;
  const missing = ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_GOOGLE_MAPS_API_KEY'].filter(
    (name) => !process.env[name],
  );
  if (missing.length) throw new Error(`[${profile}] missing build env: ${missing.join(', ')} (set them in eas.json or EAS env)`);
  for (const name of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_SUPABASE_URL']) {
    if (!process.env[name]!.startsWith('https://')) throw new Error(`[${profile}] ${name} must be https:// in release builds`);
  }
}
