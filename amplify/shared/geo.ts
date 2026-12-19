import type { GeoPoint } from './domain';

const R_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in km. Swap for Amazon Location routing (Tier 2) via DistanceProvider. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h));
}

export interface DistanceProvider {
  distanceKm(a: GeoPoint, b: GeoPoint): Promise<number> | number;
}

export const straightLine: DistanceProvider = { distanceKm: haversineKm };
