'use client';

import { Check, PenLine, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { env } from '@/core/config/env';
import { loadGoogleMaps } from './google-maps-loader';

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label?: string;
}

export interface MapPolygon {
  id: string;
  /** GeoJSON rings: [lng, lat] pairs, first ring is the boundary. */
  coordinates: number[][][];
  color: string;
}

/**
 * Google Maps view for live ops and zones. With `onDraw`, an admin can draw a polygon by
 * clicking vertices (Google retired its Drawing library, so this is a tiny built-in editor);
 * the result is returned as a closed GeoJSON ring.
 */
export function MapView({
  points = [],
  polygons = [],
  center = { lat: 12.9716, lng: 77.5946 },
  zoom = 11,
  height = 480,
  onDraw,
  drawResetKey,
}: {
  points?: MapPoint[];
  polygons?: MapPolygon[];
  center?: { lat: number; lng: number };
  zoom?: number;
  height?: number;
  onDraw?: (coordinates: number[][][]) => void;
  /** Change this to clear a finished drawing (e.g. after the zone was saved or cancelled). */
  drawResetKey?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const markers = useRef<google.maps.Marker[]>([]);
  const shapes = useRef<google.maps.Polygon[]>([]);
  const info = useRef<google.maps.InfoWindow | null>(null);
  const fitted = useRef(false);

  // drawing state
  const [drawing, setDrawing] = useState(false);
  const [vertices, setVertices] = useState<google.maps.LatLngLiteral[]>([]);
  const draft = useRef<google.maps.Polyline | google.maps.Polygon | null>(null);

  useEffect(() => {
    if (!env.googleMapsKey) return;
    let cancelled = false;
    loadGoogleMaps()
      .then((maps) => {
        if (cancelled || !el.current) return;
        const m = new maps.Map(el.current, {
          center,
          zoom,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          clickableIcons: false,
          gestureHandling: 'greedy',
        });
        info.current = new maps.InfoWindow();
        setMap(m);
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
    };
    // created once; data is synced by the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // markers
  useEffect(() => {
    if (!map) return;
    markers.current.forEach((m) => m.setMap(null));
    markers.current = points.map((p) => {
      const marker = new google.maps.Marker({
        map,
        position: { lat: p.lat, lng: p.lng },
        title: p.label,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: p.color,
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
      });
      if (p.label)
        marker.addListener('click', () => {
          info.current?.setContent(p.label!);
          info.current?.open({ map, anchor: marker });
        });
      return marker;
    });
    if (!fitted.current && points.length && !polygons.length) {
      fitted.current = true;
      if (points.length === 1) {
        map.setCenter(points[0]);
        map.setZoom(13);
      } else {
        const b = new google.maps.LatLngBounds();
        points.forEach((p) => b.extend(p));
        map.fitBounds(b, 60);
      }
    }
  }, [map, points, polygons.length]);

  // polygons
  useEffect(() => {
    if (!map) return;
    shapes.current.forEach((s) => s.setMap(null));
    shapes.current = polygons.map(
      (p) =>
        new google.maps.Polygon({
          map,
          paths: p.coordinates.map((ring) => ring.map(([lng, lat]) => ({ lat, lng }))),
          strokeColor: p.color,
          strokeWeight: 2,
          fillColor: p.color,
          fillOpacity: 0.14,
          clickable: false,
        }),
    );
    if (polygons.length) {
      const b = new google.maps.LatLngBounds();
      polygons.forEach((p) => p.coordinates.forEach((r) => r.forEach(([lng, lat]) => b.extend({ lat, lng }))));
      map.fitBounds(b, 48);
    }
  }, [map, polygons]);

  // drawing: clicks add vertices while active
  useEffect(() => {
    if (!map || !drawing) return;
    map.setOptions({ draggableCursor: 'crosshair' });
    const l = map.addListener('click', (e: google.maps.MapMouseEvent) => {
      if (e.latLng) setVertices((v) => [...v, e.latLng!.toJSON()]);
    });
    return () => {
      l.remove();
      map.setOptions({ draggableCursor: null });
    };
  }, [map, drawing]);

  useEffect(() => {
    if (!map) return;
    draft.current?.setMap(null);
    if (!vertices.length) return;
    draft.current = drawing
      ? new google.maps.Polyline({ map, path: vertices, strokeColor: '#0596d1', strokeWeight: 2, clickable: false })
      : new google.maps.Polygon({ map, paths: vertices, strokeColor: '#0596d1', strokeWeight: 2, fillColor: '#0596d1', fillOpacity: 0.2, clickable: false });
  }, [map, vertices, drawing]);

  // reset during render when the parent bumps the key (no effect → no cascading render)
  const [lastReset, setLastReset] = useState(drawResetKey);
  if (drawResetKey !== lastReset) {
    setLastReset(drawResetKey);
    setVertices([]);
    setDrawing(false);
  }

  const finish = () => {
    if (vertices.length < 3) return;
    setDrawing(false);
    const ring = vertices.map((v) => [v.lng, v.lat]);
    onDraw?.([[...ring, ring[0]]]);
  };

  if (!env.googleMapsKey) {
    return (
      <div style={{ height }} className="flex items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted">
        Set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY to show maps
      </div>
    );
  }
  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-border" style={{ height }}>
      <div ref={el} className="size-full" />
      {error ? (
        <div className="absolute inset-0 grid place-items-center bg-surface/80 text-sm text-danger">{error}</div>
      ) : null}
      {onDraw ? (
        <div className="absolute left-3 top-3 flex gap-2 rounded-xl bg-surface/95 p-1.5 shadow-card">
          {!drawing ? (
            <Button variant="secondary" className="h-8" onClick={() => { setVertices([]); setDrawing(true); }}>
              <PenLine className="size-4" /> Draw zone
            </Button>
          ) : (
            <>
              <span className="self-center px-2 text-xs text-muted">{vertices.length < 3 ? `Click the map to add corners (${vertices.length}/3+)` : `${vertices.length} corners`}</span>
              <Button variant="ghost" className="h-8 px-2" disabled={!vertices.length} onClick={() => setVertices((v) => v.slice(0, -1))} aria-label="Undo last corner">
                <Undo2 className="size-4" />
              </Button>
              <Button variant="ghost" className="h-8 px-2" onClick={() => { setVertices([]); setDrawing(false); }} aria-label="Cancel drawing">
                <X className="size-4" />
              </Button>
              <Button className="h-8" disabled={vertices.length < 3} onClick={finish}>
                <Check className="size-4" /> Finish
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
