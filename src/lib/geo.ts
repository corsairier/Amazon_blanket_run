/**
 * Amazon Location Service (v2 APIs) from the browser, authorised by a referer-
 * restricted API key that the backend publishes in amplify_outputs.json.
 */
import outputs from '../../amplify_outputs.json';
import type { GeoPoint } from '../../amplify/shared/domain';

const custom = (outputs as { custom?: { mapApiKey?: string; mapRegion?: string } }).custom ?? {};
export const MAP_KEY = custom.mapApiKey;
export const MAP_REGION = custom.mapRegion ?? 'ap-south-1';
export const mapsEnabled = Boolean(MAP_KEY);

export const styleUrl = () => `https://maps.geo.${MAP_REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${MAP_KEY}&color-scheme=Light`;

export interface RoadRoute {
  line: [number, number][];
  distanceKm: number;
  minutes: number;
}

const cache = new Map<string, Promise<RoadRoute | null>>();

/** Real road route through the stops (Amazon Location Routes). null if unavailable: callers fall back to straight lines. */
export function roadRoute(stops: GeoPoint[]): Promise<RoadRoute | null> {
  if (!MAP_KEY || stops.length < 2) return Promise.resolve(null);
  const key = stops.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join('|');
  if (!cache.has(key)) {
    const ll = (p: GeoPoint) => [p.lng, p.lat];
    const p = fetch(`https://routes.geo.${MAP_REGION}.amazonaws.com/v2/routes?key=${MAP_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Origin: ll(stops[0]),
        Destination: ll(stops[stops.length - 1]),
        Waypoints: stops.slice(1, -1).map((s) => ({ Position: ll(s) })),
        TravelMode: 'Car',
        LegGeometryFormat: 'Simple',
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const route = j?.Routes?.[0];
        if (!route) return null;
        const line = (route.Legs ?? []).flatMap((l: { Geometry?: { LineString?: [number, number][] } }) => l.Geometry?.LineString ?? []);
        return { line, distanceKm: (route.Summary?.Distance ?? 0) / 1000, minutes: Math.round((route.Summary?.Duration ?? 0) / 60) };
      })
      .catch(() => null);
    cache.set(key, p);
  }
  return cache.get(key)!;
}
