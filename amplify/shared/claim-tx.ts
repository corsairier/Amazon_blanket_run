/**
 * Transaction builders for claim state changes. Every builder returns the
 * TransactItems so callers can compose them with the claim update + outbox event.
 */
import type { Claim, ClaimLine } from './domain';
import { T, nowIso, type TxItem } from './ddb';

/** Group line quantities by key: one transaction may not touch the same item twice. */
export function totalsBy(lines: ClaimLine[], key: 'inventoryItemId' | 'needId'): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l[key], (m.get(l[key]) ?? 0) + l.qty);
  return m;
}

const upd = (TableName: string, id: string, UpdateExpression: string, values: Record<string, unknown>, ConditionExpression?: string, names?: Record<string, string>): TxItem => ({
  Update: {
    TableName,
    Key: { id },
    UpdateExpression,
    ConditionExpression,
    ExpressionAttributeValues: { ...values, ':now': nowIso() },
    ExpressionAttributeNames: names,
    ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
  },
});

/** Reserve stock: available -> reserved, guarded so it can never oversell. */
export const reserveStock = (inventoryItemId: string, qty: number, pointId: string) =>
  upd(
    T.inventory,
    inventoryItemId,
    'ADD qtyAvailable :neg, qtyReserved :q SET updatedAt = :now',
    { ':q': qty, ':neg': -qty, ':pid': pointId },
    'attribute_exists(id) AND pointId = :pid AND qtyAvailable >= :q',
  );

/** Undo a reservation (cancel / lease expiry before pickup). */
export const releaseReservation = (inventoryItemId: string, qty: number) =>
  upd(T.inventory, inventoryItemId, 'ADD qtyAvailable :q, qtyReserved :neg SET updatedAt = :now', { ':q': qty, ':neg': -qty }, 'qtyReserved >= :q');

/** Items physically leave the collection point. */
export const pickUpStock = (inventoryItemId: string, qty: number) =>
  upd(T.inventory, inventoryItemId, 'ADD qtyOnHand :neg, qtyReserved :neg SET updatedAt = :now', { ':neg': -qty, ':q': qty }, 'qtyReserved >= :q');

/** Items come back to the collection point (cancel after pickup / RETURN reroute). */
export const returnStock = (inventoryItemId: string, qty: number) =>
  upd(T.inventory, inventoryItemId, 'ADD qtyOnHand :q, qtyAvailable :q SET updatedAt = :now', { ':q': qty });

/** Pledge items to a need, guarded so a need can't be over-pledged by concurrent claims. */
export const pledgeNeed = (needId: string, qty: number) =>
  upd(
    T.need,
    needId,
    'ADD qtyOpen :neg, qtyPledged :q SET updatedAt = :now',
    { ':q': qty, ':neg': -qty, ':closed': 'CLOSED' },
    'attribute_exists(id) AND qtyOpen >= :q AND #st <> :closed',
    { '#st': 'status' },
  );

export const unpledgeNeed = (needId: string, qty: number) =>
  upd(T.need, needId, 'ADD qtyOpen :q, qtyPledged :neg SET updatedAt = :now', { ':q': qty, ':neg': -qty });

export const fulfillNeed = (needId: string, qty: number) =>
  upd(T.need, needId, 'ADD qtyPledged :neg, qtyFulfilled :q SET updatedAt = :now', { ':q': qty, ':neg': -qty });

/** Claim transition guarded by status + version (optimistic concurrency on the claim itself). */
export function claimTransition(
  claim: Claim,
  set: Record<string, unknown>,
  remove: string[] = [],
): TxItem {
  const names: Record<string, string> = { '#st': 'status', '#v': 'version' };
  const values: Record<string, unknown> = { ':expStatus': claim.status, ':expVersion': claim.version, ':one': 1 };
  const sets = ['updatedAt = :now'];
  Object.entries(set).forEach(([k, v], i) => {
    names[`#f${i}`] = k;
    values[`:f${i}`] = v;
    sets.push(`#f${i} = :f${i}`);
  });
  const expr = `SET ${sets.join(', ')} ADD #v :one${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`;
  return upd(T.claim, claim.id, expr, values, '#st = :expStatus AND #v = :expVersion', names);
}

/** Inventory + need effects of releasing a claim, depending on whether items were already picked up. */
export function releaseEffects(claim: Claim, lines: ClaimLine[] = claim.lines): TxItem[] {
  const items: TxItem[] = [];
  for (const [invId, q] of totalsBy(lines, 'inventoryItemId')) {
    items.push(claim.status === 'PICKED_UP' ? returnStock(invId, q) : releaseReservation(invId, q));
  }
  for (const [needId, q] of totalsBy(lines, 'needId')) items.push(unpledgeNeed(needId, q));
  return items;
}
