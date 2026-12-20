import { client, parseJson } from './client';
import { notifyChanged } from './store';
import { outbox, QUEUEABLE, type QueueableMutation } from './outbox';
import type { OpResult } from '../../amplify/shared/domain';

type MutationName = 'claimItems' | 'pickupClaim' | 'deliverClaim' | 'cancelClaim' | 'respondReroute' | 'upsertNeed' | 'adjustStock' | 'resetDemo';

const IDEMPOTENT: MutationName[] = ['claimItems', 'pickupClaim', 'deliverClaim', 'cancelClaim', 'respondReroute'];
const isQueueable = (n: MutationName): n is QueueableMutation => (QUEUEABLE as string[]).includes(n);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends a command. For state-changing volunteer actions we mint ONE
 * idempotency key per user action and reuse it across network retries, so a
 * flaky 3G connection can never create two claims from one tap.
 *
 * Claim-progress actions (pickup / deliver / cancel / reroute answer) also work
 * offline: they go to the outbox and are replayed with the same key later.
 * Claiming new stock stays online-only, since that needs the live inventory.
 */
export async function command<T = unknown>(
  name: MutationName,
  args: Record<string, unknown> = {},
  opts: { idempotencyKey?: string; fromOutbox?: boolean } = {},
): Promise<OpResult<T>> {
  const payload = { ...args };
  if (IDEMPOTENT.includes(name)) payload.idempotencyKey = opts.idempotencyKey ?? crypto.randomUUID();
  if ('lines' in payload && typeof payload.lines !== 'string') payload.lines = JSON.stringify(payload.lines);

  const queue = (): OpResult<T> => {
    outbox.add({ id: String(payload.idempotencyKey), name: name as QueueableMutation, args, queuedAt: new Date().toISOString() });
    return { ok: true, code: 'QUEUED', message: "You're offline. Saved on this phone; it will sync automatically.", data: null };
  };
  if (!opts.fromOutbox && isQueueable(name) && !navigator.onLine) return queue();

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fn = (client.mutations as unknown as Record<string, (a: unknown) => Promise<{ data: OpResult | null; errors?: { message: string }[] }>>)[name];
      const res = await fn(payload);
      if (res.errors?.length) {
        const msg = res.errors.map((e) => e.message).join('; ');
        // A socket/network failure surfaces as a GraphQL error with "Network" in it: treat as offline.
        if (/network|failed to fetch/i.test(msg)) throw new Error(msg);
        // Authorization / validation errors are not retryable.
        return { ok: false, code: 'ERROR', message: msg, data: null };
      }
      const r = res.data!;
      if (r.code === 'IN_PROGRESS' && attempt < 2) {
        await sleep(600);
        continue;
      }
      if (r.ok) notifyChanged();
      return { ...r, data: parseJson<T>(r.data) };
    } catch (e) {
      lastErr = e;
      await sleep(400 * (attempt + 1));
    }
  }
  if (!opts.fromOutbox && isQueueable(name)) return queue();
  return { ok: false, code: 'NETWORK', message: `Network problem: ${String((lastErr as Error)?.message ?? lastErr)}`, data: null };
}

let flushing = false;
/**
 * Replays queued actions in order. Stops at the first network failure (still
 * offline); drops an entry once the server has given a definite answer, and
 * reports that answer (e.g. "lease expired while you were offline").
 */
export async function flushOutbox(report: (r: OpResult, label: string) => void) {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    for (const e of [...outbox.list()]) {
      const r = await command(e.name, e.args, { idempotencyKey: e.id, fromOutbox: true });
      if (r.code === 'NETWORK') break;
      outbox.remove(e.id);
      report(r, e.name);
    }
  } finally {
    flushing = false;
  }
}
