import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { useTheme } from '@/ui';
import type { DeliveryMapProps, MapMarker } from './map-types';

const MARKER_ICON: Record<MapMarker['kind'], string> = { restaurant: '🍽️', home: '🏠', rider: '🛵', pin: '📍' };
const DEFAULT_CENTER = { lat: 20.5937, lng: 78.9629 };
const OVERVIEW_ZOOM = 5;

/**
 * Native map. Android uses the Google Maps SDK (map loads in the native SDKs are free, unlike
 * the web/JS API); iOS uses Apple Maps (also free). Nothing here calls a paid web service:
 * routes are drawn as a straight guide line, and live positions come from our own API.
 */
export function DeliveryMap({ markers, fitToMarkers, center, zoom = 14, height = 260, onCenterChanged, showUserLocation, route, rounded = true }: DeliveryMapProps) {
  const t = useTheme();
  const ref = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const centeredOnUser = useRef(false);
  const hasExplicitFocus = Boolean(center || markers.length);
  const start = center ?? markers[0] ?? DEFAULT_CENTER;
  const startZoom = hasExplicitFocus ? zoom : OVERVIEW_ZOOM;

  // re-fit when the set of markers moves (e.g. the rider's position updates)
  const fitKey = markers.map((m) => `${m.id}:${m.lat.toFixed(4)},${m.lng.toFixed(4)}`).join('|');
  useEffect(() => {
    if (!ready || !fitToMarkers || markers.length < 2) return;
    ref.current?.fitToCoordinates(
      markers.map((m) => ({ latitude: m.lat, longitude: m.lng })),
      { edgePadding: { top: 64, bottom: 64, left: 64, right: 64 }, animated: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitToMarkers, fitKey]);

  useEffect(() => {
    if (!ready || !center || fitToMarkers) return;
    ref.current?.animateToRegion(regionFor(center, zoom), 400);
  }, [ready, center, center?.lat, center?.lng, zoom, fitToMarkers]);

  return (
    <View style={[styles.wrap, { height, borderColor: t.border }, rounded ? styles.rounded : null]}>
      <MapView
        ref={ref}
        style={StyleSheet.absoluteFill}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        initialRegion={regionFor(start, startZoom)}
        onMapReady={() => setReady(true)}
        showsUserLocation={showUserLocation}
        showsMyLocationButton={false}
        onUserLocationChange={
          showUserLocation && !center && !markers.length
            ? (e) => {
                const coord = e.nativeEvent.coordinate;
                if (!coord || centeredOnUser.current) return;
                centeredOnUser.current = true;
                ref.current?.animateToRegion(
                  regionFor({ lat: coord.latitude, lng: coord.longitude }, zoom),
                  350,
                );
              }
            : undefined
        }
        showsPointsOfInterests={false}
        showsBuildings={false}
        showsTraffic={false}
        showsIndoors={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
        pitchEnabled={false}
        rotateEnabled={false}
        onRegionChangeComplete={onCenterChanged ? (r) => onCenterChanged({ lat: r.latitude, lng: r.longitude }) : undefined}>
        {route && route.length > 1 ? (
          <Polyline
            coordinates={route.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
            strokeColor={t.brand}
            strokeWidth={4}
            lineDashPattern={[12, 8]}
          />
        ) : null}
        {markers.map((m) => (
          <Marker
            key={m.id}
            coordinate={{ latitude: m.lat, longitude: m.lng }}
            title={m.label}
            anchor={{ x: 0.5, y: 0.5 }}
            // static bubbles: stop re-rasterising them every frame (big Android perf win)
            tracksViewChanges={false}>
            <View style={[styles.marker, { backgroundColor: m.kind === 'rider' ? t.brand : t.surfaceRaised, borderColor: m.kind === 'rider' ? t.surfaceRaised : t.brand }]}>
              <Text style={styles.glyph}>{MARKER_ICON[m.kind]}</Text>
            </View>
          </Marker>
        ))}
      </MapView>
    </View>
  );
}

/** Approximate a zoom level as a region span (Google zoom 14 ≈ 0.02° at Indian latitudes). */
function regionFor(p: { lat: number; lng: number }, zoom: number): Region {
  const delta = 360 / 2 ** (zoom + 1);
  return { latitude: p.lat, longitude: p.lng, latitudeDelta: delta, longitudeDelta: delta };
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  rounded: { borderRadius: 20 },
  marker: { width: 38, height: 38, borderRadius: 19, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  glyph: { fontSize: 18 },
});
