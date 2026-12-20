import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre resolves its worker relative to its own module file, which the bundler doesn't emit.
// Ship the (self-contained) worker as a static asset and point MapLibre at it explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

maplibregl.setWorkerUrl(workerUrl);
import type { CollectionPoint, GeoPoint, Shelter } from '../../amplify/shared/domain';
import { styleUrl } from '../lib/geo';

export interface MapRoute {
  id: string;
  line: [number, number][];
  kind: 'active' | 'suggested';
}

interface Props {
  points: (CollectionPoint & { label?: string })[];
  shelters: (Shelter & { label?: string })[];
  routes?: MapRoute[];
  focus?: GeoPoint[];
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/** Collection points (blue), shelters (red) and volunteer routes on an Amazon Location map. */
export default function MapView({ points, shelters, routes = [], focus }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: styleUrl(), center: [77.2, 28.62], zoom: 10, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('load', () => {
      m.addSource('routes', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'routes',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'kind'], 'suggested', '#b26a00', '#1f3a5f'],
          'line-width': 4,
          'line-opacity': 0.85,
          'line-dasharray': ['match', ['get', 'kind'], 'suggested', ['literal', [2, 1.5]], ['literal', [1, 0]]],
        },
      });
      setReady(true);
    });
    map.current = m;
    return () => m.remove();
  }, []);

  // Pins
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((mk) => mk.remove());
    const pin = (cls: string, p: GeoPoint, html: string) => {
      const d = document.createElement('div');
      d.className = `map-pin ${cls}`;
      return new maplibregl.Marker({ element: d }).setLngLat([p.lng, p.lat]).setPopup(new maplibregl.Popup({ offset: 12 }).setHTML(html)).addTo(m);
    };
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    markers.current = [
      ...points.map((p) => pin('map-pin-point', p, `<b>${esc(p.name)}</b><br/>${esc(p.label ?? 'Collection point')}`)),
      ...shelters.map((s) => pin('map-pin-shelter', s, `<b>${esc(s.name)}</b><br/>${esc(s.label ?? 'Shelter')}`)),
    ];
  }, [points, shelters]);

  // Routes
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource('routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: routes.filter((r) => r.line.length > 1).map((r) => ({ type: 'Feature', properties: { kind: r.kind }, geometry: { type: 'LineString', coordinates: r.line } })),
    });
  }, [routes, ready]);

  // Fit to what matters
  const focusKey = JSON.stringify(focus ?? [...points, ...shelters].map((p) => [p.lat, p.lng]));
  useEffect(() => {
    const m = map.current;
    const pts = focus?.length ? focus : [...points, ...shelters];
    if (!m || !pts.length) return;
    const b = new maplibregl.LngLatBounds();
    pts.forEach((p) => b.extend([p.lng, p.lat]));
    m.fitBounds(b, { padding: 48, maxZoom: 13, duration: 600 });
  }, [focusKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="map">
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      <div className="map-legend">
        <span><span className="map-pin map-pin-point" style={{ display: 'inline-block', verticalAlign: 'middle' }} /> Collection point</span>
        <span><span className="map-pin map-pin-shelter" style={{ display: 'inline-block', verticalAlign: 'middle' }} /> Shelter</span>
      </div>
    </div>
  );
}
