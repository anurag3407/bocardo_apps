'use client';

import { env } from '@/core/config/env';

let loading: Promise<typeof google.maps> | null = null;

/**
 * Loads the Maps JavaScript API once per page. Only the core `maps` library is used: no Places,
 * no Drawing, no Directions, so each console page view is a single Dynamic Maps load.
 */
export function loadGoogleMaps(): Promise<typeof google.maps> {
  if (typeof window === 'undefined') return Promise.reject(new Error('maps load on server'));
  if (window.google?.maps?.Map) return Promise.resolve(window.google.maps);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const cb = `__bocardoMaps${Date.now()}`;
    (window as unknown as Record<string, () => void>)[cb] = () => resolve(window.google.maps);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(env.googleMapsKey)}&v=weekly&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error('Google Maps failed to load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}
