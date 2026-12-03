import { Logger } from '@nestjs/common';
import type { LatLng } from '../../common/utils/geo';
import type { GeoOrigin, GeoProvider, RouteEstimate } from './geo-provider';
import { estimate, HaversineGeoProvider } from './haversine-geo-provider';
import { CircuitBreaker, type MapsBudget } from './maps-guard';

const ROUTES_API_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const MATRIX_API_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const MATRIX_MAX_ORIGINS = 25;
const TIMEOUT_MS = 2500;

interface ComputeRoutesResponse {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
  }>;
}

interface ComputeRouteMatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  status?: { code?: number; message?: string };
  condition?: string;
  distanceMeters?: number;
  duration?: string;
}

/**
 * Which Routes SKU the requests fall into. Google bills the most expensive feature used:
 *  - essentials: DRIVE, traffic-unaware — the cheapest tier. Durations are scaled by
 *    TWO_WHEELER_SPEEDUP because scooters beat cars through Indian city traffic.
 *  - pro: DRIVE with live traffic (about 2× the price).
 *  - enterprise: TWO_WHEELER with live traffic (the most expensive).
 * Road distance (what delivery fees use) is the same in every tier.
 */
export type RoutingTier = 'essentials' | 'pro' | 'enterprise';

/** Observed scooter vs car time over the same urban route; tune from real trip data. */
export const TWO_WHEELER_SPEEDUP = 0.85;

/**
 * Google Maps Routes API provider. Falls back to straight-line estimates on errors, an open
 * circuit or an exhausted daily budget, so maps spend can never take ordering down.
 */
export class GoogleGeoProvider implements GeoProvider {
  private readonly logger = new Logger(GoogleGeoProvider.name);
  private readonly fallback = new HaversineGeoProvider();
  private readonly breaker = new CircuitBreaker();

  constructor(
    private readonly apiKey: string,
    private readonly budget?: MapsBudget,
    private readonly tier: RoutingTier = 'essentials',
  ) {}

  private get mode() {
    return {
      travelMode: this.tier === 'enterprise' ? 'TWO_WHEELER' : 'DRIVE',
      routingPreference: this.tier === 'essentials' ? 'TRAFFIC_UNAWARE' : 'TRAFFIC_AWARE',
    };
  }

  /** Car durations stand in for scooters below the enterprise tier. */
  private scale(durationS: number) {
    return this.tier === 'enterprise' ? durationS : Math.round(durationS * TWO_WHEELER_SPEEDUP);
  }

  /** `routes` = Compute Routes (quotes); `matrix` = Route Matrix elements (dispatch). */
  private async mayCall(bucket: 'routes' | 'matrix', elements: number): Promise<boolean> {
    if (this.breaker.open) return false;
    return this.budget ? this.budget.tryConsume(bucket, elements) : true;
  }

  async route(from: LatLng, to: LatLng): Promise<RouteEstimate> {
    if (!(await this.mayCall('routes', 1))) return this.fallback.route(from, to);
    try {
      const res = await fetch(ROUTES_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
          destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
          ...this.mode,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!res.ok) {
        // Fall back to DRIVE if TWO_WHEELER is unavailable in the region
        if (res.status === 400 && this.tier === 'enterprise') {
          return this.routeDriveFallback(from, to);
        }
        throw new Error(`google routes api HTTP ${res.status}`);
      }

      const data = (await res.json()) as ComputeRoutesResponse;
      const best = data.routes?.[0];
      // proto3 JSON omits zero values, so a zero-length route has no distanceMeters
      if (!best?.duration) {
        return this.fallback.route(from, to);
      }

      this.breaker.success();
      return {
        distanceM: Math.round(best.distanceMeters ?? 0),
        durationS: this.scale(parseProtobufDuration(best.duration)),
      };
    } catch (err) {
      this.breaker.failure();
      this.logger.warn(`google route fallback: ${(err as Error).message}`);
      return this.fallback.route(from, to);
    }
  }

  async etaToDestination(origins: GeoOrigin[], destination: LatLng): Promise<RouteEstimate[]> {
    if (!origins.length) return [];

    if (origins.length > MATRIX_MAX_ORIGINS) {
      const head = await this.etaToDestination(origins.slice(0, MATRIX_MAX_ORIGINS), destination);
      const tail = await this.etaToDestination(origins.slice(MATRIX_MAX_ORIGINS), destination);
      return [...head, ...tail];
    }

    if (!(await this.mayCall('matrix', origins.length))) {
      return this.fallback.etaToDestination(origins, destination);
    }

    try {
      const res = await fetch(MATRIX_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask':
            'originIndex,destinationIndex,status,condition,distanceMeters,duration',
        },
        body: JSON.stringify({
          origins: origins.map((o) => ({
            waypoint: {
              location: {
                latLng: { latitude: o.lat, longitude: o.lng },
                ...(o.heading != null ? { heading: Math.round(o.heading) % 360 } : {}),
              },
            },
          })),
          destinations: [
            {
              waypoint: {
                location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
              },
            },
          ],
          ...this.mode,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!res.ok) throw new Error(`google route matrix HTTP ${res.status}`);

      const elements = (await res.json()) as ComputeRouteMatrixElement[];
      this.breaker.success();
      const resultMap = new Map<number, RouteEstimate>();

      for (const el of elements) {
        if (el.originIndex != null && el.duration && !el.status?.code) {
          resultMap.set(el.originIndex, {
            distanceM: Math.round(el.distanceMeters ?? 0),
            durationS: this.scale(parseProtobufDuration(el.duration)),
          });
        }
      }

      return origins.map((o, idx) => {
        const found = resultMap.get(idx);
        return found ?? estimate(o, destination);
      });
    } catch (err) {
      this.breaker.failure();
      this.logger.warn(`google matrix fallback: ${(err as Error).message}`);
      return this.fallback.etaToDestination(origins, destination);
    }
  }

  private async routeDriveFallback(from: LatLng, to: LatLng): Promise<RouteEstimate> {
    try {
      const res = await fetch(ROUTES_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
          destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!res.ok) throw new Error(`google routes drive fallback HTTP ${res.status}`);
      const data = (await res.json()) as ComputeRoutesResponse;
      const best = data.routes?.[0];
      if (!best?.duration) {
        return this.fallback.route(from, to);
      }
      this.breaker.success();
      return {
        distanceM: Math.round(best.distanceMeters ?? 0),
        durationS: Math.round(parseProtobufDuration(best.duration) * TWO_WHEELER_SPEEDUP),
      };
    } catch (err) {
      // a rejected API key also surfaces as HTTP 400, so this path must be visible
      this.breaker.failure();
      this.logger.warn(`google drive fallback: ${(err as Error).message}`);
      return this.fallback.route(from, to);
    }
  }
}

/**
 * Parses Protobuf duration strings like "540s" or "32.5s" into integer seconds.
 */
export function parseProtobufDuration(durationStr: string): number {
  if (typeof durationStr !== 'string') return 0;
  const num = parseFloat(durationStr.replace('s', ''));
  return isNaN(num) ? 0 : Math.round(num);
}
