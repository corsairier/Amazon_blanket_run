import { client, parseJson } from './client';
import { notifyChanged } from './store';
import type { OpResult } from '../../amplify/shared/domain';

type MutationName = 'claimItems' | 'pickupClaim' | 'deliverClaim' | 'cancelClaim' | 'respondReroute' | 'upsertNeed' | 'adjustStock' | 'resetDemo';

const IDEMPOTENT: MutationName[] = ['claimItems', 'pickupClaim', 'deliverClaim', 'cancelClaim', 'respondReroute'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends a command. For state-changing volunteer actions we mint ONE
 * idempotency key per user action and reuse it across network retries, so a
 * flaky 3G connection can never create two claims from one tap.
 */
export async function command<T = unknown>(name: MutationName, args: Record<string, unknown> = {}, opts: { idempotencyKey?: string } = {}): Promise<OpResult<T>> {
  const payload = { ...args };
  if (IDEMPOTENT.includes(name)) payload.idempotencyKey = opts.idempotencyKey ?? crypto.randomUUID();
  if ('lines' in payload && typeof payload.lines !== 'string') payload.lines = JSON.stringify(payload.lines);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fn = (client.mutations as unknown as Record<string, (a: unknown) => Promise<{ data: OpResult | null; errors?: { message: string }[] }>>)[name];
      const res = await fn(payload);
      if (res.errors?.length) {
        const msg = res.errors.map((e) => e.message).join('; ');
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
  return { ok: false, code: 'NETWORK', message: `Network problem: ${String((lastErr as Error)?.message ?? lastErr)}`, data: null };
}
