import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fetchAuthSession } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { CONNECTION_STATE_CHANGE, ConnectionState } from 'aws-amplify/data';
import { client, listAll, parseJson } from './client';
import { flushOutbox } from './commands';
import { useToast } from '../components/ui';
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
  /** When the data on screen was last confirmed with the server (shown when offline). */
  syncedAt: string | null;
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

// Last good server snapshot, so the app opens with data even with no signal.
const SNAP_KEY = 'br.snapshot.v1';
interface Snapshot {
  points: CollectionPoint[]; shelters: Shelter[]; inventory: InventoryItem[]; needs: ShelterNeed[]; claims: Claim[]; events: DomainEvent[]; at: string;
}
function readSnapshot(): Snapshot | null {
  try {
    return JSON.parse(localStorage.getItem(SNAP_KEY) ?? 'null');
  } catch {
    return null;
  }
}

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
  const [snap] = useState(readSnapshot);
  const [points, setPoints] = useState<CollectionPoint[]>(snap?.points ?? []);
  const [shelters, setShelters] = useState<Shelter[]>(snap?.shelters ?? []);
  const [inventory, setInventory] = useState<InventoryItem[]>(snap?.inventory ?? []);
  const [needs, setNeeds] = useState<ShelterNeed[]>(snap?.needs ?? []);
  const [claims, setClaims] = useState<Claim[]>(snap?.claims ?? []);
  const [events, setEvents] = useState<DomainEvent[]>(snap?.events ?? []);
  const [loading, setLoading] = useState(!snap);
  const [syncedAt, setSyncedAt] = useState<string | null>(snap?.at ?? null);
  const toast = useToast();
  const [live, setLive] = useState<State['live']>('connecting');
  const [lastLive, setLastLive] = useState<LiveEvent | null>(null);

  const refresh = useCallback(async () => {
    const m = client.models;
    let all;
    try {
      all = await Promise.all([
      listAll<CollectionPoint>((t) => m.CollectionPoint.list({ limit: 1000, nextToken: t })),
      listAll<Shelter>((t) => m.Shelter.list({ limit: 1000, nextToken: t })),
      listAll<InventoryItem>((t) => m.InventoryItem.list({ limit: 1000, nextToken: t })),
      listAll<ShelterNeed>((t) => m.ShelterNeed.list({ limit: 1000, nextToken: t })),
      listAll<Claim>((t) => m.Claim.list({ limit: 1000, nextToken: t })),
      listAll<DomainEvent>((t) => m.EventLog.list({ limit: 1000, nextToken: t })),
      ]);
    } catch (err) {
      // Offline or a blip: keep showing the last good data.
      console.warn('refresh failed', err);
      setLoading(false);
      return;
    }
    const [p, s, i, n, c, e] = all;
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    const next: Snapshot = {
      points: p.sort(byName),
      shelters: s.sort(byName),
      inventory: i,
      needs: n,
      claims: c.map((x) => ({ ...x, lines: (x.lines ?? []).filter(Boolean) })).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
      events: e.map((x) => ({ ...x, payload: parseJson<Record<string, unknown>>(x.payload) })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200),
      at: new Date().toISOString(),
    };
    setPoints(next.points);
    setShelters(next.shelters);
    setInventory(next.inventory);
    setNeeds(next.needs);
    setClaims(next.claims);
    setEvents(next.events);
    setSyncedAt(next.at);
    setLoading(false);
    try {
      localStorage.setItem(SNAP_KEY, JSON.stringify(next));
    } catch {
      /* storage full: the snapshot is only a convenience */
    }
  }, []);

  // Replay actions queued while offline, then tell the volunteer how each one went.
  const sync = useCallback(() => {
    flushOutbox((r) => {
      if (r.ok) toast('ok', `Synced: ${r.message ?? 'done'}`);
      else toast('warn', `Couldn't sync an offline action: ${r.message ?? r.code}`);
    });
  }, [toast]);

  // Amplify keeps the session in localStorage, shared by every tab. If another tab
  // signs in as someone else, this tab would keep showing the old user while sending
  // the new user's token. Reload so the screen always matches who is signed in.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.endsWith('.LastAuthUser')) window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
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
    sync();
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
        sync();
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
      sync();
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
  }, [refresh, sync]);

  const value = useMemo<State>(
    () => ({
      me, points, shelters, inventory, needs, claims, events, loading, live, syncedAt, lastLive, refresh,
      pointById: new Map(points.map((p) => [p.id, p])),
      shelterById: new Map(shelters.map((s) => [s.id, s])),
      needById: new Map(needs.map((n) => [n.id, n])),
    }),
    [me, points, shelters, inventory, needs, claims, events, loading, live, syncedAt, lastLive, refresh],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
