/**
 * Offline outbox. A volunteer standing in a shelter basement with no signal can
 * still tap "Picked up" / "Delivered": the command is stored locally with the
 * idempotency key minted for that tap and replayed, in order, when the network
 * comes back. Because the server de-duplicates on that key, a replay can never
 * apply an action twice, even if the original request did reach the server.
 */
import { useSyncExternalStore } from 'react';

export type QueueableMutation = 'pickupClaim' | 'deliverClaim' | 'cancelClaim' | 'respondReroute';
export const QUEUEABLE: QueueableMutation[] = ['pickupClaim', 'deliverClaim', 'cancelClaim', 'respondReroute'];

export interface OutboxEntry {
  id: string; // = idempotency key
  name: QueueableMutation;
  args: Record<string, unknown>;
  queuedAt: string;
}

const KEY = 'br.outbox.v1';
let entries: OutboxEntry[] = load();
const subs = new Set<() => void>();

function load(): OutboxEntry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}
function save(next: OutboxEntry[]) {
  entries = next;
  localStorage.setItem(KEY, JSON.stringify(entries));
  subs.forEach((s) => s());
}

export const outbox = {
  list: () => entries,
  add(e: OutboxEntry) {
    if (!entries.some((x) => x.id === e.id)) save([...entries, e]);
  },
  remove(id: string) {
    save(entries.filter((e) => e.id !== id));
  },
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
};

// Another tab of the app may have queued or flushed entries.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    entries = load();
    subs.forEach((s) => s());
  }
});

export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(outbox.subscribe, outbox.list);
}

/** What the volunteer will see for a claim with queued actions. */
export const pendingLabel: Record<QueueableMutation, string> = {
  pickupClaim: 'Pickup saved offline',
  deliverClaim: 'Delivery saved offline',
  cancelClaim: 'Cancel saved offline',
  respondReroute: 'Reroute answer saved offline',
};
