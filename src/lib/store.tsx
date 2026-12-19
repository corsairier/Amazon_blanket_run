import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fetchAuthSession } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { CONNECTION_STATE_CHANGE, ConnectionState } from 'aws-amplify/data';
import { client, listAll, parseJson } from './client';
import type { Claim, CollectionPoint, DomainEvent, InventoryItem, Role, Shelter, ShelterNeed } from '../../amplify/shared/domain';

export interface Me {
  id: string;
  name: string;
  email: string;
  groups: Role[];
}

export interface LiveEvent {
  type: string;
  aggregateId?: string | null;
  payload: Record<string, unknown>;
  at: string;
}

interface State {
  me: Me | null;
  points: CollectionPoint[];
  shelters: Shelter[];
  inventory: InventoryItem[];
  needs: ShelterNeed[];
  claims: Claim[];
  events: DomainEvent[];
  loading: boolean;
  live: 'connecting' | 'live' | 'offline';
  lastLive: LiveEvent | null;
  refresh: () => Promise<void>;
  pointById: Map<string, CollectionPoint>;
  shelterById: Map<string, Shelter>;
  needById: Map<string, ShelterNeed>;
}

const Ctx = createContext<State | null>(null);

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

/** Lets non-React code (the command client) ask the store to refetch right after a successful write. */
let refreshHook: (() => void) | null = null;
export const notifyChanged = () => refreshHook?.();

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
/** Components (e.g. the reroute banner) can react to specific live events. */
export function useLiveEvents(fn: Listener) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const l: Listener = (e) => ref.current(e);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [points, setPoints] = useState<CollectionPoint[]>([]);
  const [shelters, setShelters] = useState<Shelter[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [needs, setNeeds] = useState<ShelterNeed[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [events, setEvents] = useState<DomainEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState<State['live']>('connecting');
  const [lastLive, setLastLive] = useState<LiveEvent | null>(null);

  const refresh = useCallback(async () => {
    const m = client.models;
    const [p, s, i, n, c, e] = await Promise.all([
      listAll<CollectionPoint>((t) => m.CollectionPoint.list({ limit: 1000, nextToken: t })),
      listAll<Shelter>((t) => m.Shelter.list({ limit: 1000, nextToken: t })),
      listAll<InventoryItem>((t) => m.InventoryItem.list({ limit: 1000, nextToken: t })),
      listAll<ShelterNeed>((t) => m.ShelterNeed.list({ limit: 1000, nextToken: t })),
      listAll<Claim>((t) => m.Claim.list({ limit: 1000, nextToken: t })),
      listAll<DomainEvent>((t) => m.EventLog.list({ limit: 1000, nextToken: t })),
    ]);
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    setPoints(p.sort(byName));
    setShelters(s.sort(byName));
    setInventory(i);
    setNeeds(n);
    setClaims(c.map((x) => ({ ...x, lines: (x.lines ?? []).filter(Boolean) })).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')));
    setEvents(e.map((x) => ({ ...x, payload: parseJson<Record<string, unknown>>(x.payload) })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200));
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchAuthSession().then((s) => {
      const p = s.tokens?.idToken?.payload ?? {};
      setMe({
        id: String(p.sub ?? ''),
        name: String(p.given_name || String(p.email ?? '').split('@')[0]),
        email: String(p.email ?? ''),
        groups: ((p['cognito:groups'] as string[]) ?? []) as Role[],
      });
    });
  }, []);

  // Live updates: every committed domain event arrives here (via the outbox relay).
  // We debounce and refetch, which keeps the client trivially consistent.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    refresh();
    refreshHook = () => void refresh();
    const sub = client.subscriptions.onLiveEvent({ channel: 'global' }).subscribe({
      next: (raw) => {
        setLive('live');
        const ev: LiveEvent = {
          type: raw.type,
          aggregateId: raw.aggregateId,
          payload: parseJson<Record<string, unknown>>(raw.payload) ?? {},
          at: raw.at ?? new Date().toISOString(),
        };
        setLastLive(ev);
        listeners.forEach((l) => l(ev));
        clearTimeout(timer);
        timer = setTimeout(refresh, 250);
      },
      error: (err) => {
        console.warn('live subscription error', err);
        setLive('offline');
      },
    });
    // Track the real websocket state. Every time it (re)connects we refetch, so events that
    // landed while the socket was still handshaking or briefly down are never missed.
    const stopHub = Hub.listen('api', ({ payload }) => {
      if (payload.event !== CONNECTION_STATE_CHANGE) return;
      const state = (payload.data as { connectionState: ConnectionState }).connectionState;
      if (state === ConnectionState.Connected) {
        setLive('live');
        refresh();
      } else if (state === ConnectionState.ConnectionDisrupted || state === ConnectionState.ConnectionDisruptedPendingNetwork) {
        setLive('offline');
      } else if (state === ConnectionState.Connecting) {
        setLive('connecting');
      }
    });
    const ready = setTimeout(() => setLive((l) => (l === 'connecting' ? 'live' : l)), 3000);
    // Safety net: periodic refresh.
    const poll = setInterval(refresh, 15_000);
    const onOnline = () => {
      setLive('live');
      refresh();
    };
    const onOffline = () => setLive('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      refreshHook = null;
      stopHub();
      sub.unsubscribe();
      clearTimeout(timer);
      clearTimeout(ready);
      clearInterval(poll);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refresh]);

  const value = useMemo<State>(
    () => ({
      me, points, shelters, inventory, needs, claims, events, loading, live, lastLive, refresh,
      pointById: new Map(points.map((p) => [p.id, p])),
      shelterById: new Map(shelters.map((s) => [s.id, s])),
      needById: new Map(needs.map((n) => [n.id, n])),
    }),
    [me, points, shelters, inventory, needs, claims, events, loading, live, lastLive, refresh],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
