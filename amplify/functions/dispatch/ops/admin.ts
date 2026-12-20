import { randomUUID } from 'node:crypto';
import type { InventoryItem, ShelterNeed } from '../../../shared/domain';
import { T, getItem, modelMeta, transact, TxFailed, nowIso, type TxItem } from '../../../shared/ddb';
import { DomainError, assert, ok } from '../../../shared/errors';
import { eventPut, type Actor } from '../../../shared/events';

const isInt = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 100_000;
const norm = (s: string) => s.trim().replace(/\s+/g, ' ');

/**
 * Optimistic concurrency for HUMAN edits: the caller sends the editVersion it
 * last saw. Claims never touch editVersion (they move counters with ADD), so a
 * volunteer claiming stock does not invalidate a coordinator's edit, but two
 * coordinators editing the same row do.
 */
function versionConflict(e: unknown, label: string): never {
  if (e instanceof TxFailed) {
    const current = e.conditionFailures[0]?.item;
    throw new DomainError('VERSION_CONFLICT', `${label} was changed by someone else. Review the latest numbers and try again.`, { current });
  }
  throw e;
}

export interface UpsertNeedInput {
  needId?: string | null;
  shelterId: string;
  itemType: string;
  size: string;
  qtyRequested: number;
  priority?: number | null;
  note?: string | null;
  close?: boolean | null;
  expectedEditVersion?: number | null;
}

export async function upsertNeed(input: UpsertNeedInput, actor: Actor) {
  assert(isInt(input.qtyRequested), 'VALIDATION', 'Quantity must be a whole number');
  const now = nowIso();

  if (!input.needId) {
    assert(input.itemType?.trim() && input.size?.trim(), 'VALIDATION', 'Item type and size are required');
    const shelter = await getItem(T.shelter, input.shelterId);
    assert(shelter, 'NOT_FOUND', 'Shelter not found');
    const need: ShelterNeed & Record<string, unknown> = {
      id: randomUUID(),
      shelterId: input.shelterId,
      itemType: norm(input.itemType),
      size: norm(input.size),
      qtyRequested: input.qtyRequested,
      qtyPledged: 0,
      qtyFulfilled: 0,
      qtyOpen: input.qtyRequested,
      priority: input.priority ?? 0,
      status: 'OPEN',
      note: input.note ?? undefined,
      editVersion: 1,
      ...modelMeta('ShelterNeed', now),
    };
    await transact([
      { Put: { TableName: T.need, Item: need, ConditionExpression: 'attribute_not_exists(id)' } },
      eventPut('ShelterNeed', need.id, 'NeedCreated', actor, { shelterId: need.shelterId, itemType: need.itemType, size: need.size, qtyRequested: need.qtyRequested, qtyOpen: need.qtyOpen, priority: need.priority ?? 0 }),
    ]);
    return ok(need, 'Request posted. Volunteers can see it now.');
  }

  const need = await getItem<ShelterNeed>(T.need, input.needId);
  assert(need, 'NOT_FOUND', 'Request not found');
  const expected = input.expectedEditVersion ?? need.editVersion;
  const delta = input.qtyRequested - need.qtyRequested;
  const status = input.close ? 'CLOSED' : 'OPEN';

  const tx: TxItem[] = [
    {
      Update: {
        TableName: T.need,
        Key: { id: need.id },
        UpdateExpression: 'SET qtyRequested = :req, priority = :p, note = :note, #st = :st, updatedAt = :now ADD qtyOpen :d, editVersion :one',
        ConditionExpression: 'editVersion = :ev',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: {
          ':req': input.qtyRequested,
          ':p': input.priority ?? need.priority ?? 0,
          ':note': input.note ?? need.note ?? null,
          ':st': status,
          ':now': now,
          ':d': delta,
          ':one': 1,
          ':ev': expected,
        },
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      },
    },
    // qtyOpen after this edit is computed from the pre-image + delta; claims move qtyOpen
    // concurrently with ADD, so the advisor re-reads the item before acting on it.
    eventPut('ShelterNeed', need.id, 'NeedUpdated', actor, {
      shelterId: need.shelterId,
      itemType: need.itemType,
      size: need.size,
      before: need.qtyRequested,
      after: input.qtyRequested,
      delta,
      status,
      qtyOpen: need.qtyOpen + delta,
      qtyPledged: need.qtyPledged,
    }),
  ];
  try {
    await transact(tx);
  } catch (e) {
    versionConflict(e, 'This request');
  }
  const updated = { ...need, qtyRequested: input.qtyRequested, qtyOpen: need.qtyOpen + delta, status, editVersion: need.editVersion + 1 };
  const overPledged = updated.qtyOpen < 0;
  return ok(
    updated,
    overPledged
      ? `Updated. ${-updated.qtyOpen} items already on the way will be rerouted to other shelters.`
      : 'Request updated.',
  );
}

export interface AdjustStockInput {
  pointId: string;
  inventoryItemId?: string | null;
  itemType?: string | null;
  size?: string | null;
  qtyOnHand: number;
  expectedEditVersion?: number | null;
}

export async function adjustStock(input: AdjustStockInput, actor: Actor) {
  assert(isInt(input.qtyOnHand), 'VALIDATION', 'Quantity must be a whole number');
  const now = nowIso();

  if (!input.inventoryItemId) {
    assert(input.itemType?.trim() && input.size?.trim(), 'VALIDATION', 'Item type and size are required');
    const point = await getItem(T.point, input.pointId);
    assert(point, 'NOT_FOUND', 'Collection point not found');
    const item: InventoryItem & Record<string, unknown> = {
      id: randomUUID(),
      pointId: input.pointId,
      itemType: norm(input.itemType!),
      size: norm(input.size!),
      qtyOnHand: input.qtyOnHand,
      qtyReserved: 0,
      qtyAvailable: input.qtyOnHand,
      editVersion: 1,
      ...modelMeta('InventoryItem', now),
    };
    await transact([
      { Put: { TableName: T.inventory, Item: item, ConditionExpression: 'attribute_not_exists(id)' } },
      eventPut('InventoryItem', item.id, 'StockAdded', actor, { pointId: item.pointId, itemType: item.itemType, size: item.size, qtyOnHand: item.qtyOnHand }),
    ]);
    return ok(item, 'Stock added.');
  }

  const item = await getItem<InventoryItem>(T.inventory, input.inventoryItemId);
  assert(item, 'NOT_FOUND', 'Stock line not found');
  const delta = input.qtyOnHand - item.qtyOnHand;
  const expected = input.expectedEditVersion ?? item.editVersion;
  // Reducing stock below what volunteers have already reserved is refused.
  const minAvailable = delta < 0 ? -delta : 0;
  try {
    await transact([
      {
        Update: {
          TableName: T.inventory,
          Key: { id: item.id },
          UpdateExpression: 'SET updatedAt = :now ADD qtyOnHand :d, qtyAvailable :d, editVersion :one',
          ConditionExpression: 'editVersion = :ev AND qtyAvailable >= :min',
          ExpressionAttributeValues: { ':now': now, ':d': delta, ':one': 1, ':ev': expected, ':min': minAvailable },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      eventPut('InventoryItem', item.id, 'StockAdjusted', actor, { pointId: item.pointId, itemType: item.itemType, size: item.size, before: item.qtyOnHand, after: input.qtyOnHand, delta }),
    ]);
  } catch (e) {
    if (e instanceof TxFailed) {
      const cur = e.conditionFailures[0]?.item as InventoryItem | undefined;
      if (cur && cur.editVersion === expected) {
        throw new DomainError('CONFLICT', `Can't go below ${cur.qtyReserved} — those items are reserved by volunteers.`, { current: cur });
      }
    }
    versionConflict(e, 'This stock line');
  }
  return ok({ ...item, qtyOnHand: input.qtyOnHand, qtyAvailable: item.qtyAvailable + delta, editVersion: item.editVersion + 1 }, 'Stock updated.');
}
