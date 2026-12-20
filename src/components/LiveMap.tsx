import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { sumQty, type Claim, type GeoPoint } from '../../amplify/shared/domain';
import { useStore } from '../lib/store';
import { mapsEnabled, roadRoute, type RoadRoute } from '../lib/geo';
import type { MapRoute } from './MapView';

// MapLibre is ~800 KB: only download it when a map is actually on screen.
const MapView = lazy(() => import('./MapView'));

/** Stops for a claim: collection point, then each shelter it delivers to (or the reroute target). */
function claimStops(c: Claim, pointById: Map<string, GeoPoint>, shelterById: Map<string, GeoPoint>, suggested = false): GeoPoint[] {
  const ids = [...new Set(c.lines.map((l) => l.shelterId))];
  const s = c.rerouteSuggestion;
  let shelterIds = ids;
  if (suggested && s?.kind === 'MOVE' && s.toShelterId) {
    // The original shelter stays on the route only if it still gets part of the load.
    const keepsFrom = c.lines.some((l) => l.shelterId === s.fromShelterId && l.qty > s.qty);
    shelterIds = [...ids.filter((id) => keepsFrom || id !== s.fromShelterId), s.toShelterId];
  }
  return [pointById.get(c.pointId), ...shelterIds.map((id) => shelterById.get(id))].filter(Boolean) as GeoPoint[];
}

/**
 * Live map for the dispatch board. Pins carry live stock / need counts; active
 * claims are drawn on real roads (Amazon Location Routes), and a pending reroute
 * is drawn dashed so the volunteer can see the new plan before accepting.
 */
export function LiveMap({ claims, showEta = false }: { claims: Claim[]; showEta?: boolean }) {
  const { points, shelters, inventory, needs, pointById, shelterById } = useStore();
  const [roads, setRoads] = useState<Record<string, RoadRoute | null>>({});

  const plans = useMemo(
    () =>
      claims.flatMap((c) => {
        const out: { id: string; kind: MapRoute['kind']; stops: GeoPoint[]; claim: Claim }[] = [{ id: c.id, kind: 'active', stops: claimStops(c, pointById, shelterById), claim: c }];
        if (c.rerouteSuggestion?.kind === 'MOVE') out.push({ id: `${c.id}:s`, kind: 'suggested', stops: claimStops(c, pointById, shelterById, true), claim: c });
        return out;
      }),
    [claims, pointById, shelterById],
  );

  const planKey = plans.map((p) => p.id + p.stops.map((s) => s.lat + ',' + s.lng).join(';')).join('|');
  useEffect(() => {
    let live = true;
    plans.forEach((p) => roadRoute(p.stops).then((r) => live && setRoads((m) => ({ ...m, [p.id]: r }))));
    return () => {
      live = false;
    };
  }, [planKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const routes: MapRoute[] = plans.map((p) => ({
    id: p.id,
    kind: p.kind,
    line: roads[p.id]?.line?.length ? roads[p.id]!.line : p.stops.map((s) => [s.lng, s.lat] as [number, number]),
  }));

  const pointPins = useMemo(
    () => points.map((p) => ({ ...p, label: `${inventory.filter((i) => i.pointId === p.id).reduce((s, i) => s + i.qtyAvailable, 0)} items available` })),
    [points, inventory],
  );
  const shelterPins = useMemo(
    () => shelters.map((s) => ({ ...s, label: `${needs.filter((n) => n.shelterId === s.id && n.status !== 'CLOSED').reduce((t, n) => t + Math.max(0, n.qtyOpen), 0)} items still needed` })),
    [shelters, needs],
  );

  if (!mapsEnabled) return null;
  const mine = plans.find((p) => p.kind === 'active');
  const eta = mine && roads[mine.id];
  return (
    <>
      <Suspense fallback={<div className="map" />}>
        <MapView points={pointPins} shelters={shelterPins} routes={routes} focus={showEta && mine ? plans.flatMap((p) => p.stops) : undefined} />
      </Suspense>
      {showEta && mine && eta && (
        <p className="map-eta muted">
          🚗 Current route: <b>{eta.distanceKm.toFixed(1)} km</b>, about <b>{eta.minutes} min</b> by road for {sumQty(mine.claim.lines)} items
          {plans.some((p) => p.kind === 'suggested') && ' · dashed line = suggested new route'}
        </p>
      )}
    </>
  );
}
