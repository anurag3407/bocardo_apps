import { Alert, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { isApiError } from '../api/api-error';
import { httpClient } from '../api/http-client';
import { supabase } from '../auth/supabase';
import { kv, readPersistedSession } from '../storage/kv';

/**
 * Background GPS for riders. Runs as an Android foreground service / iOS background
 * location session so tracking survives the app being backgrounded or the screen off.
 * Points that fail to upload (no network) are queued and replayed in order.
 */
export const LOCATION_TASK = 'bocardo-rider-location';
const QUEUE_KEY = 'rider-location-queue';
const MAX_QUEUE = 300;

interface Point {
  lat: number;
  lng: number;
  accuracyM?: number;
  speedMps?: number;
  heading?: number;
  isMock: boolean;
  recordedAt: string;
}

const toPoint = (l: Location.LocationObject): Point => ({
  lat: l.coords.latitude,
  lng: l.coords.longitude,
  accuracyM: l.coords.accuracy ?? undefined,
  speedMps: l.coords.speed !== null && l.coords.speed >= 0 ? l.coords.speed : undefined,
  heading: l.coords.heading !== null && l.coords.heading >= 0 ? l.coords.heading : undefined,
  isMock: Boolean((l as { mocked?: boolean }).mocked),
  recordedAt: new Date(l.timestamp).toISOString(),
});

let flushing = false;
const buffer: Point[] = [];
let hydrated = false;
let lastSuccessAt = 0;

async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const queued: Point[] = JSON.parse((await kv.getItem(QUEUE_KEY)) ?? '[]');
    if (queued.length) buffer.unshift(...queued.slice(-MAX_QUEUE));
  } catch {
    // corrupted queue: start clean
  }
}

/** Sends queued + new points; stops immediately when offline or unauthenticated. */
export async function uploadPoints(points: Point[]) {
  await hydrate();
  buffer.push(...points);
  if (buffer.length > MAX_QUEUE) buffer.splice(0, buffer.length - MAX_QUEUE);
  if (flushing) return;
  flushing = true;
  try {
    while (buffer.length) {
      const batch = buffer.slice(0, 100);
      await httpClient('/rider/location', {
        method: 'POST',
        body: JSON.stringify({ points: batch }),
      });
      // Only remove what was actually accepted; points queued during the await
      // stay in the buffer for the next iteration.
      buffer.splice(0, batch.length);
      lastSuccessAt = Date.now();
    }
    await kv.removeItem(QUEUE_KEY);
  } catch (err) {
    if (isApiError(err) && (err.status === 409 || err.status === 403 || err.status === 401)) {
      // Server says rider is offline or unauthorized: clear stale points instead of
      // re-queuing up to 300 points and repeating rejected uploads.
      buffer.splice(0, buffer.length);
      await kv.removeItem(QUEUE_KEY).catch(() => undefined);
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const persisted = data.session ?? (await readPersistedSession().catch(() => null));
      if (err.status === 409 || err.status === 403 || !persisted) {
        await stopTracking().catch(() => undefined);
      }
      return;
    }
    await kv.setItem(QUEUE_KEY, JSON.stringify(buffer.slice(-MAX_QUEUE)));
  } finally {
    flushing = false;
  }
}

/** Drop unsent points when a different rider signs in on this device. */
export async function clearLocationQueue() {
  buffer.splice(0, buffer.length);
  await kv.removeItem(QUEUE_KEY);
}

// Must be defined at module scope and imported at app start (see app/_layout.tsx).
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  await uploadPoints(data.locations.map(toPoint));
});

export class BackgroundPermissionError extends Error {
  constructor() {
    super('Allow location "All the time" so customers can track deliveries while the app is in the background');
  }
}

/**
 * Adaptive GPS. A fix every 5 s drains a budget phone in ~3.5 h; riders need a full shift.
 *  - idle   (online, waiting for an offer): every 30 s (`distanceInterval: 0` so stationary
 *           riders keep emitting heartbeats within the dispatch freshness window).
 *  - active (on a trip): every 10 s / 20 m, high accuracy — smooth live tracking for customers.
 */
export type TrackingMode = 'idle' | 'active';

const PROFILES: Record<TrackingMode, Pick<Location.LocationTaskOptions, 'accuracy' | 'timeInterval' | 'distanceInterval' | 'deferredUpdatesInterval'>> = {
  idle: { accuracy: Location.Accuracy.Balanced, timeInterval: 30_000, distanceInterval: 0, deferredUpdatesInterval: 30_000 },
  active: { accuracy: Location.Accuracy.High, timeInterval: 10_000, distanceInterval: 20, deferredUpdatesInterval: 10_000 },
};
const MODE_KEY = 'rider-tracking-mode';

/**
 * Prominent In-App Disclosure for Google Play and App Store compliance.
 * Mandated prior to requesting background location on mobile platforms.
 */
async function promptBackgroundDisclosure(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      'Location Access in Background',
      'Bocardo Rider collects location data to enable real-time order dispatch, navigation, and live customer tracking even when the app is closed or not in use.\n\nPlease select "Allow all the time" in the next prompt so you do not miss nearby delivery orders.',
      [
        { text: 'Not Now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Agree & Continue', onPress: () => resolve(true) },
      ],
      { cancelable: false },
    );
  });
}

export async function ensureTrackingPermissions() {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') throw new BackgroundPermissionError();

  const currentBg = await Location.getBackgroundPermissionsAsync();
  if (currentBg.status !== 'granted') {
    const agreed = await promptBackgroundDisclosure();
    if (!agreed) throw new BackgroundPermissionError();
    const bg = await Location.requestBackgroundPermissionsAsync();
    if (bg.status !== 'granted') throw new BackgroundPermissionError();
  }
}

export async function startTracking(mode: TrackingMode = 'idle') {
  await ensureTrackingPermissions();

  const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (running && (await kv.getItem(MODE_KEY)) === mode) return;
  if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK);

  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    ...PROFILES[mode],
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.OtherNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: mode === 'active' ? 'Delivery in progress' : 'You are on duty',
      notificationBody: mode === 'active' ? 'Sharing live location with the customer' : 'Waiting for delivery requests',
      notificationColor: '#FF5A1F',
      killServiceOnDestroy: false,
    },
  });
  await kv.setItem(MODE_KEY, mode);
}

/** Switches GPS profile only if tracking is already running (never starts it implicitly). */
export async function setTrackingMode(mode: TrackingMode) {
  if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) return;
  if ((await kv.getItem(MODE_KEY)) === mode) return;
  await startTracking(mode);
}

export async function stopTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  await kv.removeItem(MODE_KEY);
}

/** Emits an immediate location heartbeat on resume/launch if no recent ping succeeded. */
export async function syncCurrentLocation(minIntervalMs = 25_000): Promise<void> {
  if (Date.now() - lastSuccessAt < minIntervalMs) return;
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    await uploadPoints([toPoint(pos)]);
  } catch {
    // best effort; background task still runs
  }
}

export async function lastKnownPosition(): Promise<{ lat: number; lng: number } | null> {
  const pos = await Location.getLastKnownPositionAsync().catch(() => null);
  return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
}

export async function currentPosition() {
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/** Opens turn-by-turn navigation in Google Maps (falls back to the browser). */
/**
 * Turn-by-turn in the Google Maps app (free for us — no Directions API call). On Android the
 * `google.navigation:` intent starts navigation straight away in two-wheeler mode (`mode=l`);
 * elsewhere the universal link opens Maps (or the browser) with the route.
 */
export function navigationUrl(lat: number, lng: number) {
  if (Platform.OS === 'android') return `google.navigation:q=${lat},${lng}&mode=l`;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=two-wheeler`;
}

export const navigationFallbackUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=two-wheeler`;
