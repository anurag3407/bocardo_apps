import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../auth/supabase';
import { kv } from '../storage/kv';

const BUCKET = 'delivery-proofs';

export interface DoorstepDraft {
  uri: string;
  path?: string;
  lat?: number;
  lng?: number;
}

const draftKey = (riderId: string, orderId: string) => `proof-draft:${riderId}:${orderId}`;

/** The camera can kill the app; the captured local file must outlive the JS state. */
export async function saveDoorstepDraft(
  riderId: string,
  orderId: string,
  draft: DoorstepDraft,
): Promise<void> {
  await kv.setItem(draftKey(riderId, orderId), JSON.stringify(draft)).catch(() => undefined);
}

export async function loadDoorstepDraft(
  riderId: string,
  orderId: string,
): Promise<DoorstepDraft | null> {
  const raw = await kv.getItem(draftKey(riderId, orderId)).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DoorstepDraft;
    if (typeof parsed?.uri !== 'string' || !/^(file|content):\/\//.test(parsed.uri)) return null;
    if (parsed.path && !parsed.path.startsWith(riderId + '/' + orderId + '/')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearDoorstepDraft(riderId: string, orderId: string): Promise<void> {
  await kv.removeItem(draftKey(riderId, orderId)).catch(() => undefined);
}

export class CameraPermissionError extends Error {
  constructor() {
    super('Camera access is needed to photograph the delivered package');
  }
}

/** Opens the camera (no gallery: the photo must be taken at the door, now). */
export async function captureDoorstepPhoto(): Promise<string | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new CameraPermissionError();
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.4, exif: false, allowsEditing: false });
  return result.canceled ? null : result.assets[0].uri;
}

/**
 * Uploads to the private `delivery-proofs` bucket under `<riderId>/<orderId>/` — storage RLS
 * only lets a rider write into their own folder; the API verifies the path on delivery.
 */
export async function uploadDoorstepPhoto(riderId: string, orderId: string, uri: string): Promise<string> {
  const path = `${riderId}/${orderId}/${Date.now()}.jpg`;
  if (!/^(file|content):\/\//.test(uri)) throw new Error('Please retake the photo.');
  const body = await (await fetch(uri)).arrayBuffer();
  if (!body.byteLength) throw new Error('The photo was empty. Please retake it.');
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return path;
}
