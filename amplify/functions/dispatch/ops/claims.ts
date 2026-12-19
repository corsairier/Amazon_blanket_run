import { randomUUID } from 'node:crypto';
import type { Claim, ClaimLine, InventoryItem, ShelterNeed } from '../../../shared/domain';
import { ACTIVE_CLAIM_STATUSES, sumQty } from '../../../shared/domain';
import { T, INDEX, batchGet, getItem, modelMeta, queryAll, transact, TxFailed, metrics, type TxItem } from '../../../shared/ddb';
import { DomainError, assert, ok } from '../../../shared/errors';
import { eventPut, type Actor } from '../../../shared/events';
import {
  claimTransition,
  fulfillNeed,
  pickUpStock,
  pledgeNeed,
  releaseEffects,
  reserveStock,
  totalsBy,
} from '../../../shared/claim-tx';

const LEASE_MINUTES = Number(process.env.LEASE_MINUTES ?? 30);
const IN_TRANSIT_HOURS = Number(process.env.IN_TRANSIT_HOURS ?? 6);
const MAX_ACTIVE_CLAIMS = Number(process.env.MAX_ACTIVE_CLAIMS ?? 3);
const MAX_LINES = 10;
const MAX_QTY_PER_LINE = 200;

const isCoordinator = (a: Actor) => a.groups.includes('COORDINATOR');

export async function loadClaim(id: string): Promise<Claim> {
  const claim = await getItem<Claim>(T.claim, id);
  assert(claim, 'NOT_FOUND', 'Claim not found');
  return claim;
}

function assertOwnerOrCoordinator(claim: Claim, actor: Actor) {
  assert(claim.volunteerId === actor.id || isCoordinator(actor), 'FORBIDDEN', 'This is not your claim');
}

/** Turn a cancelled transaction into a human answer: what ran out, and how much is left. */
function explainClaimConflict(e: TxFailed, kinds: { kind: string; qty: number }[]): DomainError {
  metrics.addMetric('ClaimConflicts', 'Count', 1);
  const conflicts = e.conditionFailures.map((r) => {
    const { kind, qty } = kinds[r.index] ?? { kind: 'claim', qty: 0 };
    const item = r.item as Partial<InventoryItem & ShelterNeed> | undefined;
    const left = kind === 'inventory' ? Math.max(0, item?.qtyAvailable ?? 0) : Math.max(0, item?.qtyOpen ?? 0);
    return { kind, id: item?.id, itemType: item?.itemType, size: item?.size, wanted: qty, left, closed: item?.status === 'CLOSED' };
  });
  const partial = conflicts.filter((c) => c.left > 0 && !c.closed);
  if (!partial.length) {
    return new DomainError('CONFLICT', 'Someone just claimed this bundle. Pick another one; the list has refreshed.', { conflicts });
  }
  const parts = partial.map((c) =>
    c.kind === 'inventory'
      ? `only ${c.left} ${c.itemType} (${c.size}) left at this point`
      : `the shelter now needs only ${c.left} ${c.itemType} (${c.size})`,
  );
  return new DomainError('CONFLICT', `Someone got there first: ${parts.join('; ')}. Lower the quantity and try again.`, { conflicts });
}

export interface ClaimItemsInput {
  pointId: string;
  lines: { inventoryItemId: string; needId: string; qty: number }[];
  idempotencyKey: string;
}

export async function claimItems(input: ClaimItemsInput, actor: Actor) {
  const rawLines = typeof input.lines === 'string' ? JSON.parse(input.lines) : input.lines;
  assert(Array.isArray(rawLines) && rawLines.length > 0, 'VALIDATION', 'Pick at least one item');
  assert(rawLines.length <= MAX_LINES, 'VALIDATION', `At most ${MAX_LINES} lines per claim`);
  for (const l of rawLines) {
    assert(Number.isInteger(l.qty) && l.qty > 0 && l.qty <= MAX_QTY_PER_LINE, 'VALIDATION', 'Quantities must be whole numbers between 1 and 200');
  }

  // Anti-hoarding: cap the number of concurrently active claims per volunteer.
  const mine = await queryAll<Claim>({
    TableName: T.claim,
    IndexName: INDEX.claimByVolunteer,
    KeyConditionExpression: 'volunteerId = :v',
    ExpressionAttributeValues: { ':v': actor.id },
  });
  const active = mine.filter((c) => ACTIVE_CLAIM_STATUSES.includes(c.status));
  assert(isCoordinator(actor) || active.length < MAX_ACTIVE_CLAIMS, 'LIMIT_REACHED', `You already have ${active.length} active pickups. Deliver or cancel one first.`);

  const [items, needs] = await Promise.all([
    batchGet<InventoryItem>(T.inventory, rawLines.map((l: ClaimLine) => l.inventoryItemId)),
    batchGet<ShelterNeed>(T.need, rawLines.map((l: ClaimLine) => l.needId)),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const needById = new Map(needs.map((n) => [n.id, n]));

  const lines: ClaimLine[] = rawLines.map((l: ClaimLine) => {
    const item = itemById.get(l.inventoryItemId);
    const need = needById.get(l.needId);
    assert(item && item.pointId === input.pointId, 'VALIDATION', 'Item is not stocked at this collection point');
    assert(need, 'NOT_FOUND', 'Shelter request not found');
    assert(
      item.itemType.toLowerCase() === need.itemType.toLowerCase() && item.size.toLowerCase() === need.size.toLowerCase(),
      'VALIDATION',
      `Item ${item.itemType} (${item.size}) does not match the request for ${need.itemType} (${need.size})`,
    );
    return { inventoryItemId: item.id, needId: need.id, shelterId: need.shelterId, itemType: need.itemType, size: need.size, qty: l.qty };
  });

  const now = new Date();
  const claim: Claim & Record<string, unknown> = {
    id: randomUUID(),
    volunteerId: actor.id,
    volunteerName: actor.name,
    pointId: input.pointId,
    status: 'CLAIMED',
    lines,
    leaseExpiresAt: new Date(now.getTime() + LEASE_MINUTES * 60_000).toISOString(),
    version: 1,
    ...modelMeta('Claim', now.toISOString()),
  };

  const tx: TxItem[] = [];
  const kinds: { kind: string; qty: number }[] = [];
  for (const [invId, q] of totalsBy(lines, 'inventoryItemId')) {
    tx.push(reserveStock(invId, q, input.pointId));
    kinds.push({ kind: 'inventory', qty: q });
  }
  for (const [needId, q] of totalsBy(lines, 'needId')) {
    tx.push(pledgeNeed(needId, q));
    kinds.push({ kind: 'need', qty: q });
  }
  tx.push({ Put: { TableName: T.claim, Item: claim, ConditionExpression: 'attribute_not_exists(id)' } });
  kinds.push({ kind: 'claim', qty: 0 });
  tx.push(eventPut('Claim', claim.id, 'ClaimCreated', actor, { pointId: input.pointId, lines, totalQty: sumQty(lines), leaseExpiresAt: claim.leaseExpiresAt }));
  kinds.push({ kind: 'event', qty: 0 });

  try {
    await transact(tx);
  } catch (e) {
    if (e instanceof TxFailed) throw explainClaimConflict(e, kinds);
    throw e;
  }
  metrics.addMetric('ClaimsCreated', 'Count', 1);
  metrics.addMetric('ItemsClaimed', 'Count', sumQty(lines));
  return ok(claim, `Claimed ${sumQty(lines)} items. Pick them up within ${LEASE_MINUTES} minutes.`);
}

export async function pickupClaim(input: { claimId: string }, actor: Actor) {
  const claim = await loadClaim(input.claimId);
  assertOwnerOrCoordinator(claim, actor);
  assert(claim.status === 'CLAIMED', 'INVALID_STATE', `Claim is ${claim.status}, not waiting for pickup`);
  assert(!claim.leaseExpiresAt || new Date(claim.leaseExpiresAt) > new Date(), 'LEASE_EXPIRED', 'This claim expired and the items were released. Claim again.');

  const now = new Date();
  const tx: TxItem[] = [...totalsBy(claim.lines, 'inventoryItemId')].map(([id, q]) => pickUpStock(id, q));
  tx.push(
    claimTransition(claim, {
      status: 'PICKED_UP',
      pickedUpAt: now.toISOString(),
      leaseExpiresAt: new Date(now.getTime() + IN_TRANSIT_HOURS * 3_600_000).toISOString(),
    }),
  );
  tx.push(eventPut('Claim', claim.id, 'ClaimPickedUp', actor, { pointId: claim.pointId, totalQty: sumQty(claim.lines) }));
  await runClaimTx(tx);
  metrics.addMetric('ClaimsPickedUp', 'Count', 1);
  return ok({ ...claim, status: 'PICKED_UP', version: claim.version + 1 }, 'Picked up. Safe travels!');
}

export async function deliverClaim(input: { claimId: string }, actor: Actor) {
  const claim = await loadClaim(input.claimId);
  assertOwnerOrCoordinator(claim, actor);
  assert(claim.status === 'PICKED_UP', 'INVALID_STATE', `Claim is ${claim.status}; pick it up before delivering`);

  const tx: TxItem[] = [...totalsBy(claim.lines, 'needId')].map(([id, q]) => fulfillNeed(id, q));
  tx.push(claimTransition(claim, { status: 'DELIVERED', deliveredAt: new Date().toISOString() }, ['rerouteSuggestion']));
  tx.push(eventPut('Claim', claim.id, 'ClaimDelivered', actor, { lines: claim.lines, totalQty: sumQty(claim.lines) }));
  await runClaimTx(tx);
  metrics.addMetric('ClaimsDelivered', 'Count', 1);
  metrics.addMetric('ItemsDelivered', 'Count', sumQty(claim.lines));
  return ok({ ...claim, status: 'DELIVERED', version: claim.version + 1 }, `Delivered ${sumQty(claim.lines)} items. Thank you!`);
}

export async function cancelClaim(input: { claimId: string; reason?: string | null }, actor: Actor) {
  const claim = await loadClaim(input.claimId);
  assertOwnerOrCoordinator(claim, actor);
  return releaseClaim(claim, 'CANCELLED', actor, input.reason ?? undefined);
}

/** Shared by cancel and the lease sweeper. */
export async function releaseClaim(claim: Claim, to: 'CANCELLED' | 'EXPIRED', actor: Actor, reason?: string) {
  assert(claim.status === 'CLAIMED' || claim.status === 'PICKED_UP', 'INVALID_STATE', `Claim is already ${claim.status}`);
  const tx = releaseEffects(claim);
  tx.push(claimTransition(claim, { status: to }, ['rerouteSuggestion']));
  tx.push(eventPut('Claim', claim.id, to === 'EXPIRED' ? 'ClaimExpired' : 'ClaimCancelled', actor, { fromStatus: claim.status, reason, lines: claim.lines }));
  await runClaimTx(tx);
  metrics.addMetric(to === 'EXPIRED' ? 'ClaimsExpired' : 'ClaimsCancelled', 'Count', 1);
  return ok({ ...claim, status: to, version: claim.version + 1 }, to === 'EXPIRED' ? 'Claim expired; items released.' : 'Claim cancelled; items released.');
}

export async function runClaimTx(tx: TxItem[]) {
  try {
    await transact(tx);
  } catch (e) {
    if (e instanceof TxFailed) {
      throw new DomainError('CONFLICT', 'This claim was changed by someone else (or the system) a moment ago. Refresh and try again.', {
        reasons: e.reasons.map((r) => r.code),
      });
    }
    throw e;
  }
}
