export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  kind: 'restaurant' | 'home' | 'rider' | 'pin';
  label?: string;
}

/** Provider-neutral map props (implemented with react-native-maps: Google on Android, Apple on iOS). */
export interface DeliveryMapProps {
  markers: MapMarker[];
  /** Fit the camera to all markers (otherwise centers on `center`). */
  fitToMarkers?: boolean;
  center?: { lat: number; lng: number };
  zoom?: number;
  height?: number;
  /** Called with the map center after the user pans (address pin picker). */
  onCenterChanged?: (center: { lat: number; lng: number }) => void;
  showUserLocation?: boolean;
  /** Dashed guide line through these points (no paid Directions call). */
  route?: { lat: number; lng: number }[];
  /** Rounded card corners (default) vs full-bleed. */
  rounded?: boolean;
}
