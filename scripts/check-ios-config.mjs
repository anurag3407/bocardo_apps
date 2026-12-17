#!/usr/bin/env node
/**
 * Offline smoke test for the three independent Expo projects. Requires their local deps.
 * Does not load a real .env, copy a service file, sign an app, or contact Firebase / EAS.
 * Run all: node scripts/check-ios-config.mjs
 * Run one: node scripts/check-ios-config.mjs customer-app
 * Include offline macOS native generation: node scripts/check-ios-config.mjs --prebuild
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const apps = ['customer-app', 'restaurant-app', 'rider-app'];
const prebuild = process.argv.includes('--prebuild');
const selected = process.argv.slice(2).filter((name) => name !== '--prebuild');
const read = (path) => readFileSync(path, 'utf8');

function verifyIcon(path) {
  const png = readFileSync(path);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'Expected a PNG icon');
  assert.equal(png.readUInt32BE(16), 1024, 'Icon width');
  assert.equal(png.readUInt32BE(20), 1024, 'Icon height');
  assert.equal(png[25], 2, 'App Store icon should be RGB, without an alpha channel');
  for (let i = 8; i + 12 <= png.length; i += png.readUInt32BE(i) + 12) {
    assert.notEqual(png.toString('ascii', i + 4, i + 8), 'tRNS', 'No icon transparency');
  }
}

// Load just the local policy functions with synthetic environment and no native module execution.
function loadTs(ts, path, env, stubs) {
  const source = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(source, {
    exports, URL, process: { env },
    require(id) {
      assert.ok(Object.hasOwn(stubs, id), 'Unexpected import: ' + id);
      return stubs[id];
    },
  }, { filename: path, timeout: 2000 });
  return exports;
}

function testBuildGuards(ts, dir, env) {
  const check = (overrides) => loadTs(ts, join(dir, 'app.config.ts'), { ...env, ...overrides }, {
    'expo/config-plugins': {},
    'node:fs': { existsSync: (path) => path === env.GOOGLE_SERVICE_INFO_PLIST },
  });
  check({});
  for (const url of ['http://api.example.test', 'https://127.0.0.1', 'https://user@api.example.test',
    'https://example.test/#token', 'https://example.test?key=something', 'https://', 'https://localhost']) {
    assert.throws(() => check({ EXPO_PUBLIC_API_URL: url }), /EXPO_PUBLIC_API_URL/);
  }
  assert.throws(() => check({ EXPO_PUBLIC_SUPABASE_ANON_KEY: ' ' }), /EXPO_PUBLIC_SUPABASE_ANON_KEY/);
  assert.throws(() => check({ GOOGLE_SERVICE_INFO_PLIST: '/missing' }), /GOOGLE_SERVICE_INFO_PLIST/);
  assert.throws(() => check({ EXPO_PUBLIC_IOS_APP_STORE_ID: '0000000000' }), /EXPO_PUBLIC_IOS_APP_STORE_ID/);
  assert.throws(() => check({ EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN: 'fixture' }), /APP_CHECK_DEBUG_TOKEN/);
  assert.throws(() => check({ EAS_BUILD_PLATFORM: 'android' }), /GOOGLE_MAPS_API_KEY/);
  check({ EAS_BUILD_PLATFORM: 'android', EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: 'fixture', GOOGLE_SERVICE_INFO_PLIST: '' });
}

function testUpdatePolicy(ts, dir, app) {
  const apiUrl = 'https://api.example.test';
  const env = {};
  const { resolveUpdate } = loadTs(ts, join(dir, 'src/core/app-config/use-app-config.ts'), env, {
    'expo-application': {}, 'react-native': {}, '@tanstack/react-query': {}, '../api/http-client': {},
    '../config/env': { env: { app, apiUrl } },
  });
  const filename = '/bocardo-' + app + '-9.0.0.apk';
  const android = { minVersion: '8.0.0', latestVersion: '9.0.0', apkUrl: apiUrl + '/releases' + filename };
  const ios = { latestVersion: '1.10.0', minVersion: '1.7.0', releaseNotes: 'iOS only' };
  const mixed = { ...android, iosRelease: ios };
  const disabled = (result) => {
    assert.equal(result.updateRequired, false);
    assert.equal(result.updateAvailable, false);
    assert.equal(result.updateUrl, null);
  };
  disabled(resolveUpdate('ios', '1.0.0', mixed));
  env.EXPO_PUBLIC_IOS_APP_STORE_ID = '0000000000';
  disabled(resolveUpdate('ios', '1.0.0', mixed));
  env.EXPO_PUBLIC_IOS_APP_STORE_ID = '1234567890';
  disabled(resolveUpdate('ios', '1.0.0', android));
  disabled(resolveUpdate('ios', '1.0.0', { ...mixed, iosRelease: null }));
  disabled(resolveUpdate('ios', '1.0.0', { ...mixed, iosRelease: { ...ios, minVersion: '2.0.0' } }));
  disabled(resolveUpdate('ios', '1.0.0', { ...mixed, iosRelease: { ...ios, latestVersion: 'bad' } }));
  disabled(resolveUpdate('ios', null, mixed));
  disabled(resolveUpdate('ios', '1.10.0', mixed));
  const required = resolveUpdate('ios', '1.0.0', mixed);
  assert.equal(required.updateUrl, 'https://apps.apple.com/app/id1234567890');
  assert.equal(required.updateRequired, true);
  assert.equal(required.releaseNotes, 'iOS only');
  const optional = resolveUpdate('ios', '1.9.9', mixed);
  assert.equal(optional.updateAvailable, true);
  assert.equal(optional.updateRequired, false);
  assert.equal(resolveUpdate('android', '1.0.0', mixed).updateUrl, android.apkUrl);
  assert.equal(resolveUpdate('android', '1.0.0', mixed).updateRequired, true);
  disabled(resolveUpdate('android', '1.0.0', { ...mixed, apkUrl: required.updateUrl }));
  disabled(resolveUpdate('android', '1.0.0', { ...mixed, apkUrl: 'https://untrusted.example.test' + filename }));
  disabled(resolveUpdate('android', '1.0.0', { ...mixed, apkUrl: apiUrl + '/releases/bocardo-unknown-9.0.0.apk' }));
  env.EXPO_PUBLIC_APK_BASE_URL = 'https://cdn.example.test/apps/';
  const cdn = { ...android, apkUrl: 'https://cdn.example.test/apps' + filename };
  assert.equal(resolveUpdate('android', '1.0.0', cdn).updateUrl, cdn.apkUrl);
  disabled(resolveUpdate('web', '1.0.0', mixed));
}

/** Optional macOS-only, real generated native files, no Xcode build or CocoaPods installation. */
function checkGeneratedProject(temp, env, app) {
  assert.equal(process.platform, 'darwin', '--prebuild uses macOS plutil');
  const prebuild = spawnSync(process.execPath, [
    'node_modules/expo/bin/cli', 'prebuild', '--platform', 'ios', '--no-install',
    '--template', './node_modules/expo/template.tgz',
  ], { cwd: temp, env, encoding: 'utf8', timeout: 120_000 });
  if (prebuild.error) throw prebuild.error;
  assert.equal(prebuild.status, 0, prebuild.stderr.slice(-1800));

  const ios = join(temp, 'ios');
  const files = readdirSync(ios, { recursive: true });
  function required(suffix) {
    const path = files.find((file) => file.endsWith(suffix));
    assert.ok(path, 'Missing generated ' + suffix);
    return join(ios, path);
  }
  function plist(suffix) {
    const file = required(suffix);
    const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', file], { cwd: temp, env, encoding: 'utf8' });
    assert.equal(result.status, 0, 'Invalid Apple property list: ' + suffix);
    return JSON.parse(result.stdout);
  }
  const info = plist('/Info.plist');
  const capabilities = plist('.entitlements');
  const privacy = plist('/PrivacyInfo.xcprivacy');
  assert.equal(capabilities['aps-environment'], 'production');
  assert.equal(capabilities['com.apple.developer.devicecheck.appattest-environment'], 'production');
  assert.equal(info.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
  assert.equal(info.UIBackgroundModes.includes('location'), app === 'rider');
  assert.ok(privacy.NSPrivacyCollectedDataTypes.length && privacy.NSPrivacyAccessedAPITypes.length);
  assert.ok(read(required('/project.pbxproj')).includes('PrivacyInfo.xcprivacy'));
  const swift = read(required('/AppDelegate.swift'));
  const check = swift.indexOf('RNFBAppCheckModule.sharedInstance()');
  assert.ok(check >= 0 && check < swift.indexOf('FirebaseApp.configure()'), 'App Check must precede Firebase initialization');
  assert.equal(swift.match(/FirebaseApp\.configure\(\)/g)?.length, 1, 'Configure Firebase exactly once');
  verifyIcon(required('.appiconset/App-Icon-1024x1024@1x.png'));
  console.log(app + ': PASS: Expo prebuild, generated plists, privacy resource, icon and Firebase startup order.');
}

function checkProject(project) {
  assert.ok(apps.includes(project), 'Expected a mobile app directory: ' + apps.join(', '));
  const app = project.replace(/-app$/, '');
  const dir = join(root, project);
  const ts = createRequire(join(dir, 'package.json'))('typescript');
  const temp = mkdtempSync(join(tmpdir(), 'bocardo-ios-'));
  try {
    for (const name of ['app.config.ts', 'package.json']) copyFileSync(join(dir, name), join(temp, name));
    // Do not point native project generation or its cache at the developer's working tree.
    if (prebuild) {
      cpSync(join(dir, 'assets'), join(temp, 'assets'), { recursive: true });
      mkdirSync(join(temp, 'node_modules'));
      for (const name of readdirSync(join(dir, 'node_modules'))) {
        if (!name.startsWith('.') || name === '.bin') {
          symlinkSync(join(dir, 'node_modules', name), join(temp, 'node_modules', name));
        }
      }
    } else {
      for (const name of ['node_modules', 'assets']) symlinkSync(join(dir, name), join(temp, name), 'dir');
    }
    const file = join(temp, 'synthetic.plist');
    writeFileSync(file, '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>' +
      '<key>BUNDLE_ID</key><string>app.bocardo.' + app + '</string>' +
      '<key>GOOGLE_APP_ID</key><string>1:123456789012:ios:aaaaaaaaaa</string></dict></plist>');
    const env = {
      HOME: temp, PATH: process.env.PATH, CI: '1', EXPO_NO_DOTENV: '1', EXPO_OFFLINE: '1',
      EXPO_NO_TELEMETRY: '1', SENTRY_DISABLE_AUTO_UPLOAD: 'true', EAS_BUILD_PROFILE: 'production',
      EAS_BUILD_PLATFORM: 'ios', EXPO_PUBLIC_API_URL: 'https://api.example.test',
      EXPO_PUBLIC_SUPABASE_URL: 'https://db.example.test', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
      GOOGLE_SERVICE_INFO_PLIST: file,
    };
    testBuildGuards(ts, dir, env);
    testUpdatePolicy(ts, dir, app);
    const eas = JSON.parse(read(join(dir, 'eas.json')));
    assert.equal(eas.build.production.distribution, 'store');
    assert.equal(eas.build.production.ios.simulator, false);
    assert.equal(eas.build.production.ios.buildConfiguration, 'Release');
    assert.equal(eas.build.simulator.ios.simulator, true);
    for (const telemetry of [false, true]) {
      const result = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'config', '--type', 'introspect', '--json'], {
        cwd: temp, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 90_000,
        env: telemetry ? { ...env, EXPO_PUBLIC_POSTHOG_KEY: 'fixture', EXPO_PUBLIC_SENTRY_DSN: 'https://fixture@errors.example.test/1' } : env,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, project + ': Expo introspection failed: ' + result.stderr.slice(-1500));
      const config = JSON.parse(result.stdout);
      const { infoPlist: plist, entitlements, podfileProperties } = config._internal.modResults.ios;
      const rider = app === 'rider';
      const customer = app === 'customer';
      assert.equal(config.ios.bundleIdentifier, 'app.bocardo.' + app);
      assert.equal(config.ios.deploymentTarget, '16.4');
      assert.equal(config.ios.supportsTablet === true, app === 'restaurant');
      assert.equal(config.version, JSON.parse(read(join(dir, 'package.json'))).version);
      verifyIcon(join(dir, config.ios.icon || config.icon));
      if (customer) {
        const adaptive = config.android.adaptiveIcon;
        assert.equal(adaptive.backgroundColor, '#0BDCFC');
        const canvas = readFileSync(join(dir, adaptive.foregroundImage));
        assert.equal(canvas.readUInt32BE(16), 432);
        assert.equal(canvas.readUInt32BE(20), 432);
        const mark = readFileSync(join(dir, 'assets/images/brand-mark.png'));
        assert.equal(mark.readUInt32BE(16), mark.readUInt32BE(20));
        assert.ok(mark.readUInt32BE(16) <= 264, 'Mark must fit inside the Android 66dp safe zone.');
      }
      assert.equal(entitlements['aps-environment'], 'production');
      assert.equal(entitlements['com.apple.developer.devicecheck.appattest-environment'], 'production');
      assert.equal(podfileProperties['ios.useFrameworks'], 'static');
      assert.deepEqual(plist.NSAppTransportSecurity, { NSAllowsArbitraryLoads: false });
      assert.equal(plist.NSLocalNetworkUsageDescription, undefined);
      assert.equal(plist.NSBonjourServices, undefined);
      const schemes = plist.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes);
      assert.ok(schemes.includes('app-1-123456789012-ios-aaaaaaaaaa'), 'Phone auth callback');
      assert.ok(schemes.includes('bocardo-' + app), 'App URL scheme');
      assert.ok(plist.UIBackgroundModes.includes('remote-notification') && plist.UIBackgroundModes.includes('fetch'));
      assert.equal(plist.UIBackgroundModes.includes('location'), rider);
      assert.match(plist.NSMicrophoneUsageDescription, /in-app calls/);
      assert.match(plist.NSLocationWhenInUseUsageDescription, /location/i);
      assert.equal(Boolean(plist.NSLocationAlwaysAndWhenInUseUsageDescription), rider);
      assert.equal(Boolean(plist.NSCameraUsageDescription), rider);
      assert.equal(Boolean(plist.NSPhotoLibraryUsageDescription), !customer);
      assert.equal(plist.NSMotionUsageDescription, undefined);
      assert.equal(plist.NSLocationTemporaryUsageDescriptionDictionary, undefined);
      if (customer) assert.deepEqual(plist.LSApplicationQueriesSchemes, ['tez', 'phonepe', 'paytmmp']);
      const privacy = config.ios.privacyManifests;
      assert.equal(privacy.NSPrivacyTracking, false);
      const types = privacy.NSPrivacyCollectedDataTypes.map((entry) => entry.NSPrivacyCollectedDataType);
      const collects = (type) => types.includes('NSPrivacyCollectedDataType' + type);
      assert.equal(new Set(types).size, types.length);
      assert.ok(collects('CustomerSupport') && collects('PhoneNumber'));
      assert.equal(collects('PhotosorVideos'), !customer);
      assert.equal(collects('PurchaseHistory'), customer);
      assert.equal(collects('ProductInteraction'), telemetry);
      assert.equal(collects('CrashData'), telemetry);
      assert.equal(collects('PerformanceData'), telemetry);
    }
    if (prebuild) checkGeneratedProject(temp, env, app);
    console.log(project + ': PASS: production Expo introspection with/without telemetry, icons, build guards and platform update policy.');
  } finally {
    // Only the temporary fixture tree created above; symlink targets are never removed.
    rmSync(temp, { recursive: true, force: true });
  }
}

for (const app of selected.length ? selected : apps) checkProject(app);
