import * as Battery from 'expo-battery';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

/**
 * Budget Android skins (Xiaomi/MIUI, Vivo/Funtouch, Oppo/ColorOS…) kill background apps
 * aggressively. Riders need two things whitelisted: Android battery optimisation, and the
 * OEM's own "autostart"/background-launch list.
 */
const packageName = () => Constants.expoConfig?.android?.package ?? 'app.bocardo.rider';

// Android IntentLauncher rejects concurrent startActivityAsync calls ("activity is already started").
let intentInFlight = false;

async function launchIntent(
  action: string,
  params: IntentLauncher.IntentLauncherParams,
): Promise<{ ok: boolean; busy?: boolean }> {
  if (intentInFlight) return { ok: false, busy: true };
  intentInFlight = true;
  try {
    await IntentLauncher.startActivityAsync(action, params);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already started/i.test(msg)) return { ok: false, busy: true };
    return { ok: false };
  } finally {
    intentInFlight = false;
  }
}

export async function isBatteryRestricted(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await Battery.isBatteryOptimizationEnabledAsync();
  } catch {
    return false;
  }
}

/** System dialog "Let app always run in background?" (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS). */
export async function requestUnrestrictedBattery() {
  const res = await launchIntent(IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, {
    data: `package:${packageName()}`,
  });
  if (!res.ok && !res.busy) {
    await openAppSettings();
  }
}

interface OemScreen {
  label: string;
  packageName: string;
  className: string;
}

const OEM_AUTOSTART: { match: RegExp; screens: OemScreen[] }[] = [
  {
    match: /xiaomi|redmi|poco/,
    screens: [{ label: 'Autostart', packageName: 'com.miui.securitycenter', className: 'com.miui.permcenter.autostart.AutoStartManagementActivity' }],
  },
  {
    match: /oppo|realme/,
    screens: [
      { label: 'Startup manager', packageName: 'com.coloros.safecenter', className: 'com.coloros.safecenter.permission.startup.StartupAppListActivity' },
      { label: 'Startup manager', packageName: 'com.oppo.safe', className: 'com.oppo.safe.permission.startup.StartupAppListActivity' },
    ],
  },
  {
    match: /vivo|iqoo/,
    screens: [
      { label: 'Background start', packageName: 'com.vivo.permissionmanager', className: 'com.vivo.permissionmanager.activity.BgStartUpManagerActivity' },
      { label: 'Background start', packageName: 'com.iqoo.secure', className: 'com.iqoo.secure.ui.phoneoptimize.BgStartUpManager' },
    ],
  },
  {
    match: /oneplus/,
    screens: [{ label: 'Auto-launch', packageName: 'com.oneplus.security', className: 'com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity' }],
  },
  {
    match: /huawei|honor/,
    screens: [{ label: 'App launch', packageName: 'com.huawei.systemmanager', className: 'com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity' }],
  },
];

/** The OEM-specific screen to show, if this phone's maker is known to kill background apps. */
export function oemAutostartLabel(): string | null {
  if (Platform.OS !== 'android') return null;
  const maker = `${Device.manufacturer ?? ''} ${Device.brand ?? ''}`.toLowerCase();
  return OEM_AUTOSTART.find((o) => o.match.test(maker))?.screens[0].label ?? null;
}

export async function openOemAutostartSettings() {
  const maker = `${Device.manufacturer ?? ''} ${Device.brand ?? ''}`.toLowerCase();
  const entry = OEM_AUTOSTART.find((o) => o.match.test(maker));
  for (const screen of entry?.screens ?? []) {
    const res = await launchIntent('android.intent.action.MAIN', {
      packageName: screen.packageName,
      className: screen.className,
    });
    if (res.ok || res.busy) return;
  }
  await openAppSettings();
}

async function openAppSettings() {
  const res = await launchIntent(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, {
    data: `package:${packageName()}`,
  });
  if (!res.ok && !res.busy) {
    await Linking.openSettings().catch(() => undefined);
  }
}
