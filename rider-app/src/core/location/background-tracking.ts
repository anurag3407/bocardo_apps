import { Alert, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { isApiError } from '../api/api-error';
import { httpClient } from '../api/http-client';
import { afterUpload, restoreQueue } from './queue-policy';
import { kv, readPersistedSession } from '../storage/kv';

/**
 * Background GPS for riders. Runs as an Android foreground service / iOS background
 * location session so tracking survives the app being backgrounded or the screen off.
 * Points that fail to upload (no network) are queued and replayed in order.
 */
export const LOCATION_TASK = 'bocardo-rider-location';
const QUEUE_KEY = 'rider-location-queue';
const MAX_QUEUE = 300;
const OWNER_KEY = 'rider-tracking-owner';
const ALWAYS = Platform.OS === 'ios' ? 'Always' : 'Allow all the time';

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

type Queue = { owner: string; since: number; points: Point[]; flushing: boolean; signal: AbortSignal };
let currentQueue: Promise<Queue | null> | undefined;
let lifetime = new AbortController();
let trackingStopped = false;
let lastSuccessAt = 0;

async function hydrate(signal: AbortSignal): Promise<Queue | null> {
  const [rawOwner, raw, session] = await Promise.all([
    kv.getItem(OWNER_KEY), kv.getItem(QUEUE_KEY), readPersistedSession(),
  ]);
  const { owner, since } = JSON.parse(rawOwner ?? '{}');
  if (!owner || !Number.isFinite(since) || owner !== session?.user?.id || signal.aborted) return null;
  return { owner, since, signal, flushing: false, points: restoreQueue<Point>(raw, owner, since) };
}

/** Only upload points from this rider's current duty window, including headless restarts. */
export async function uploadPoints(points: Point[]) {
  if (trackingStopped) return;
  const pending = currentQueue ??= hydrate(lifetime.signal).catch(() => null);
  const queue = await pending;
  if (!queue) {
    if (currentQueue === pending) currentQueue = undefined;
    return;
  }
  if (queue.signal.aborted) return;
  const eligible = points.filter((point) => Date.parse(point.recordedAt) >= queue.since);
  queue.points = [...queue.points, ...eligible].slice(-MAX_QUEUE);
  if (queue.flushing || !queue.points.length) return;
  queue.flushing = true;
  try {
    while (queue.points.length && !queue.signal.aborted) {
      const session = await readPersistedSession();
      if (queue.signal.aborted || !session || session.user?.id !== queue.owner) return;
      const batch = queue.points.slice(0, 100);
      await httpClient('/rider/location', {
        method: 'POST',
        signal: queue.signal,
        body: JSON.stringify({ points: batch }),
      });
      if (queue.signal.aborted) return;
      queue.points = afterUpload(queue.points, batch);
      lastSuccessAt = Date.now();
    }
    if (!queue.signal.aborted) await kv.removeItem(QUEUE_KEY);
  } catch (err) {
    if (queue.signal.aborted) return;
    if (isApiError(err) && [409, 403, 401].includes(err.status)) {
      const session = await readPersistedSession().catch(() => null);
      if (queue.signal.aborted) return;
      queue.points = [];
      await kv.removeItem(QUEUE_KEY).catch(() => undefined);
      if (err.status !== 401 || !session) await stopTracking().catch(() => undefined);
      return;
    }
    await kv.setItem(QUEUE_KEY, JSON.stringify({ owner: queue.owner, points: queue.points })).catch(() => undefined);
  } finally {
    queue.flushing = false;
  }
}

// Must be defined at module scope and imported at app start (see app/_layout.tsx).
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  await uploadPoints(data.locations.map(toPoint));
});

export class BackgroundPermissionError extends Error {
  constructor() {
    super('Set Location to “' + ALWAYS + '” for Bocardo Rider in Settings before going on duty.');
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
      'Share location while on duty?',
      'While you are online, Bocardo Rider uses your location to match nearby orders and share trip progress with the customer, even with the screen locked or the app in the background. Going offline stops sharing.\n\nChoose “' + ALWAYS + '” for Location in your device settings.',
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

// Serialise native task changes: a mode switch and sign-out can otherwise race and restart GPS.
let lifecycle: Promise<void> = Promise.resolve();
function schedule(change: () => Promise<void>) {
  const result = lifecycle.then(change);
  lifecycle = result.catch(() => undefined);
  return result;
}

export function startTracking(mode: TrackingMode = 'idle') {
  const signal = lifetime.signal;
  return schedule(async () => {
    if (signal.aborted) return;
    const session = await readPersistedSession();
    if (!session?.user?.id) throw new Error('Sign in again to share your location.');
    // Only an explicit duty switch may ask for permission. A reboot or returning
    // from Settings must not summon a new permission request.
    const [fg, bg] = await Promise.all([
      Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync(),
    ]);
    if (signal.aborted) return;
    if (!fg.granted || !bg.granted) throw new BackgroundPermissionError();
    const owner = session.user.id;
    const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
    const raw = await kv.getItem(OWNER_KEY);
    let previous: { owner?: string; since?: number } | null = null;
    try { previous = raw ? JSON.parse(raw) : null; } catch { /* damaged record: begin a new shift */ }
    const sameOwner = previous?.owner === owner && Number.isFinite(previous?.since);
    if (running && sameOwner && (await kv.getItem(MODE_KEY)) === mode) {
      if (!signal.aborted) trackingStopped = false;
      return;
    }
    if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    if (signal.aborted) return;
    if (!sameOwner) {
      currentQueue = undefined;
      await kv.removeItem(QUEUE_KEY);
      await kv.setItem(OWNER_KEY, JSON.stringify({ owner, since: Date.now() }));
    }

    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      ...PROFILES[mode],
      pausesUpdatesAutomatically: false,
      activityType: Location.ActivityType.OtherNavigation,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: mode === 'active' ? 'Delivery in progress' : 'You are on duty',
        notificationBody: mode === 'active' ? 'Sharing live location with the customer' : 'Waiting for delivery requests',
        notificationColor: '#0677A8',
        killServiceOnDestroy: false,
      },
    });
    if (signal.aborted) return;
    trackingStopped = false;
    await kv.setItem(MODE_KEY, mode);
  });
}

export function stopTracking() {
  trackingStopped = true;
  lifetime.abort();
  lifetime = new AbortController();
  currentQueue = undefined;
  lastSuccessAt = 0;
  return schedule(async () => {
    try {
      if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
        await Location.stopLocationUpdatesAsync(LOCATION_TASK);
      }
    } finally {
      await Promise.all([kv.removeItem(MODE_KEY), kv.removeItem(OWNER_KEY), kv.removeItem(QUEUE_KEY)]);
      currentQueue = undefined;
    }
  });
}

/** Emits an immediate location heartbeat on resume/launch if no recent ping succeeded. */
export async function syncCurrentLocation(minIntervalMs = 25_000): Promise<void> {
  if (trackingStopped || Date.now() - lastSuccessAt < minIntervalMs) return;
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

export async function currentPosition(timeoutMs = 15_000) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Could not get your location. Check GPS and try again.')), timeoutMs);
      }),
    ]);
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } finally {
    clearTimeout(timeout);
  }
}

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
