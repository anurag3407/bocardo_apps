import { httpClient } from '../api/http-client';
import * as Location from 'expo-location';

export interface GeocodedPlace {
  label: string;
  line1: string;
  city: string | null;
  pincode: string | null;
  lat: number;
  lng: number;
}

export interface PlacePrediction {
  placeId: string;
  label: string;
  mainText: string;
  secondaryText: string;
}

/**
 * Reverse geocode a coordinate, cheapest source first:
 *  1. the phone's own geocoder (Android Geocoder / Apple CLGeocoder) — free, no API key, no quota;
 *  2. Bocardo's Maps gateway (Google, cached per ~20 m cell for a day in Redis).
 * Moving the address pin around therefore almost never reaches a billed Google call.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<GeocodedPlace | null> {
  const local = await deviceReverseGeocode(lat, lng);
  if (local) return local;
  try {
    return await httpClient<GeocodedPlace | null>(`/maps/reverse-geocode?lat=${lat}&lng=${lng}`);
  } catch {
    return null;
  }
}

async function deviceReverseGeocode(lat: number, lng: number): Promise<GeocodedPlace | null> {
  try {
    const [a] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    // a usable delivery address needs at least a locality and something street-level
    const area = a?.district ?? a?.subregion ?? null;
    const street = [a?.streetNumber, a?.street].filter(Boolean).join(' ') || a?.name || null;
    if (!a || !a.city || !(street || area)) return null;
    const line1 = street ?? area ?? '';
    const label = a.formattedAddress ?? [line1, area !== line1 ? area : null, a.city, a.postalCode].filter(Boolean).join(', ');
    return { label, line1, city: a.city, pincode: a.postalCode ?? null, lat, lng };
  } catch {
    return null; // no geocoder on this device / offline
  }
}

/**
 * Queries Places Autocomplete through Bocardo's backend gateway with a Session Token.
 * All keystrokes in a single address search session are bundled under this token,
 * capping billing at Google's flat session rate.
 */
export async function autocompletePlaces(
  query: string,
  sessionToken: string,
  near?: { lat: number; lng: number },
): Promise<PlacePrediction[]> {
  if (query.trim().length < 3) return [];
  const coords = near ? `&lat=${near.lat}&lng=${near.lng}` : '';
  try {
    const predictions = await httpClient<PlacePrediction[]>(
      `/maps/autocomplete?query=${encodeURIComponent(query)}&sessionToken=${sessionToken}${coords}`,
    );
    return predictions ?? [];
  } catch {
    return [];
  }
}

/**
 * Resolves place details (exact coordinates & structured address) using the session token.
 */
export async function getPlaceDetails(
  placeId: string,
  sessionToken?: string,
): Promise<GeocodedPlace | null> {
  const tokenParam = sessionToken ? `&sessionToken=${sessionToken}` : '';
  try {
    return await httpClient<GeocodedPlace | null>(
      `/maps/place-details?placeId=${encodeURIComponent(placeId)}${tokenParam}`,
    );
  } catch {
    return null;
  }
}
