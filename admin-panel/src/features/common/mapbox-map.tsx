'use client';

import type { Map as MapboxMap } from 'mapbox-gl';
import { useEffect, useRef } from 'react';
import { env } from '@/core/config/env';

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label?: string;
}

export interface MapPolygon {
  id: string;
  coordinates: number[][][];
  color: string;
}

/**
 * Thin Mapbox GL wrapper used by live ops and zones. Swapping to Google Maps means
 * re-implementing this component's props only.
 */
export function MapView({
  points = [],
  polygons = [],
  center = { lat: 12.9716, lng: 77.5946 },
  zoom = 11,
  height = 480,
  onReady,
}: {
  points?: MapPoint[];
  polygons?: MapPolygon[];
  center?: { lat: number; lng: number };
  zoom?: number;
  height?: number;
  onReady?: (map: MapboxMap) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapboxMap | null>(null);
  const markers = useRef<{ remove: () => void }[]>([]);
  const renderedPolyIds = useRef<Set<string>>(new Set());
  const fittedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const polyIds = renderedPolyIds.current;
    void import('mapbox-gl').then(({ default: mapboxgl }) => {
      if (cancelled || !container.current || map.current) return;
      mapboxgl.accessToken = env.mapboxToken;
      map.current = new mapboxgl.Map({
        container: container.current,
        style: 'mapbox://styles/mapbox/streets-v12',
        center: [center.lng, center.lat],
        zoom,
      });
      map.current.addControl(new mapboxgl.NavigationControl(), 'top-right');
      map.current.on('load', () => onReady?.(map.current!));
    });
    return () => {
      cancelled = true;
      polyIds.clear();
      map.current?.remove();
      map.current = null;
    };
    // the map is created once; data updates are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    void import('mapbox-gl').then(({ default: mapboxgl }) => {
      markers.current.forEach((mk) => mk.remove());
      markers.current = points.map((p) =>
        new mapboxgl.Marker({ color: p.color })
          .setLngLat([p.lng, p.lat])
          .setPopup(p.label ? new mapboxgl.Popup({ offset: 20 }).setText(p.label) : undefined)
          .addTo(m),
      );
      if (!fittedRef.current && points.length > 0 && polygons.length === 0) {
        fittedRef.current = true;
        if (points.length === 1) {
          m.easeTo({ center: [points[0].lng, points[0].lat], zoom: 13 });
        } else {
          const bounds = new mapboxgl.LngLatBounds();
          for (const p of points) bounds.extend([p.lng, p.lat]);
          m.fitBounds(bounds, { padding: 60, maxZoom: 14 });
        }
      }
    });
  }, [points, polygons.length]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = () => {
      const nextIds = new Set(polygons.map((p) => p.id));
      for (const oldId of renderedPolyIds.current) {
        if (!nextIds.has(oldId)) {
          const sourceId = `poly-${oldId}`;
          if (m.getLayer(`${sourceId}-fill`)) m.removeLayer(`${sourceId}-fill`);
          if (m.getLayer(`${sourceId}-line`)) m.removeLayer(`${sourceId}-line`);
          if (m.getSource(sourceId)) m.removeSource(sourceId);
          renderedPolyIds.current.delete(oldId);
        }
      }

      for (const p of polygons) {
        const sourceId = `poly-${p.id}`;
        const data = {
          type: 'Feature' as const,
          properties: {},
          geometry: { type: 'Polygon' as const, coordinates: p.coordinates },
        };
        const existing = m.getSource(sourceId) as { setData?: (d: unknown) => void } | undefined;
        if (existing?.setData) existing.setData(data);
        else {
          m.addSource(sourceId, { type: 'geojson', data });
          m.addLayer({ id: `${sourceId}-fill`, type: 'fill', source: sourceId, paint: { 'fill-color': p.color, 'fill-opacity': 0.14 } });
          m.addLayer({ id: `${sourceId}-line`, type: 'line', source: sourceId, paint: { 'line-color': p.color, 'line-width': 2 } });
        }
        renderedPolyIds.current.add(p.id);
      }

      if (polygons.length > 0) {
        void import('mapbox-gl').then(({ default: mapboxgl }) => {
          const bounds = new mapboxgl.LngLatBounds();
          let hasCoord = false;
          for (const p of polygons) {
            for (const ring of p.coordinates) {
              for (const coord of ring) {
                if (coord.length >= 2) {
                  bounds.extend([coord[0], coord[1]]);
                  hasCoord = true;
                }
              }
            }
          }
          if (hasCoord) m.fitBounds(bounds, { padding: 48, maxZoom: 13 });
        });
      }
    };
    if (m.isStyleLoaded()) draw();
    else m.once('load', draw);
  }, [polygons]);

  if (!env.mapboxToken) {
    return (
      <div style={{ height }} className="flex items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted">
        Set NEXT_PUBLIC_MAPBOX_TOKEN to show maps
      </div>
    );
  }
  return <div ref={container} style={{ height }} className="w-full overflow-hidden rounded-xl border border-border" />;
}
