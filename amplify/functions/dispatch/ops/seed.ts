import { randomUUID } from 'node:crypto';
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { T, ddb, modelMeta, nowIso, scanAll, transact } from '../../../shared/ddb';
import { ok } from '../../../shared/errors';
import { eventPut, type Actor } from '../../../shared/events';

/** Realistic Delhi winter demo data: community collection points and rain baseras (night shelters). */
const POINTS = [
  { key: 'lajpat', name: 'Lajpat Nagar Community Hall', address: 'Lajpat Nagar II, New Delhi', lat: 28.5677, lng: 77.2433, openHours: '9am – 9pm' },
  { key: 'rohini', name: 'Rohini Sector 9 Gurudwara Hall', address: 'Sector 9, Rohini, Delhi', lat: 28.7158, lng: 77.1169, openHours: '6am – 10pm' },
  { key: 'dwarka', name: 'Dwarka Sector 6 RWA Office', address: 'Sector 6, Dwarka, New Delhi', lat: 28.5921, lng: 77.0460, openHours: '10am – 8pm' },
  { key: 'mayur', name: 'Mayur Vihar Ph-1 Public Library', address: 'Mayur Vihar Phase 1, Delhi', lat: 28.6080, lng: 77.2950, openHours: '10am – 7pm' },
];

const SHELTERS = [
  { key: 'pushta', name: 'Yamuna Pushta Rain Basera', address: 'Yamuna Pushta, near Kashmere Gate', lat: 28.6580, lng: 77.2390, capacity: 250, contactName: 'Ravi Kumar' },
  { key: 'sarai', name: 'Sarai Kale Khan Night Shelter', address: 'Near ISBT Sarai Kale Khan', lat: 28.5880, lng: 77.2560, capacity: 120, contactName: 'Meena Devi' },
  { key: 'nizam', name: 'Nizamuddin Basti Shelter', address: 'Hazrat Nizamuddin, New Delhi', lat: 28.5910, lng: 77.2420, capacity: 80, contactName: 'Imran Ali' },
  { key: 'aiims', name: 'AIIMS Subway Rain Basera', address: 'Near AIIMS Metro, Ansari Nagar', lat: 28.5672, lng: 77.2100, capacity: 150, contactName: 'Sunita Sharma' },
  { key: 'rohini-s', name: 'Rohini Sector 3 Night Shelter', address: 'Sector 3, Rohini, Delhi', lat: 28.6990, lng: 77.1010, capacity: 90, contactName: 'Harpreet Singh' },
];

const STOCK: [string, string, string, number][] = [
  ['lajpat', 'Blanket', 'Single', 60], ['lajpat', 'Blanket', 'Double', 25], ['lajpat', 'Jacket', 'Kids', 30], ['lajpat', 'Jacket', 'Adult M', 20],
  ['rohini', 'Blanket', 'Single', 40], ['rohini', 'Jacket', 'Adult L', 35], ['rohini', 'Sweater', 'Adult M', 30],
  ['dwarka', 'Blanket', 'Double', 30], ['dwarka', 'Jacket', 'Kids', 15], ['dwarka', 'Socks', 'Free size', 100],
  ['mayur', 'Blanket', 'Single', 45], ['mayur', 'Jacket', 'Adult M', 25], ['mayur', 'Sweater', 'Kids', 20],
];

const NEEDS: [string, string, string, number, number][] = [
  ['pushta', 'Blanket', 'Single', 50, 2], ['pushta', 'Jacket', 'Adult M', 20, 1], ['pushta', 'Socks', 'Free size', 60, 0],
  ['sarai', 'Blanket', 'Single', 30, 1], ['sarai', 'Jacket', 'Kids', 25, 2],
  ['nizam', 'Blanket', 'Double', 15, 1], ['nizam', 'Jacket', 'Kids', 10, 1], ['nizam', 'Sweater', 'Kids', 12, 0],
  ['aiims', 'Blanket', 'Single', 25, 2], ['aiims', 'Jacket', 'Adult L', 15, 1],
  ['rohini-s', 'Blanket', 'Single', 20, 1], ['rohini-s', 'Jacket', 'Adult L', 20, 1], ['rohini-s', 'Sweater', 'Adult M', 15, 0],
];

async function wipe(table: string) {
  const items = await scanAll<{ id: string }>(table);
  for (let i = 0; i < items.length; i += 25) {
    await ddb.send(new BatchWriteCommand({ RequestItems: { [table]: items.slice(i, i + 25).map((it) => ({ DeleteRequest: { Key: { id: it.id } } })) } }));
  }
  return items.length;
}

async function putAll(table: string, items: Record<string, unknown>[]) {
  for (let i = 0; i < items.length; i += 25) {
    await ddb.send(new BatchWriteCommand({ RequestItems: { [table]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) } }));
  }
}

export async function resetDemo(actor: Actor) {
  for (const t of [T.claim, T.inventory, T.need, T.point, T.shelter, T.event]) await wipe(t);

  const at = nowIso();
  const pointIds = new Map(POINTS.map((p) => [p.key, randomUUID()]));
  const shelterIds = new Map(SHELTERS.map((s) => [s.key, randomUUID()]));

  await putAll(T.point, POINTS.map(({ key, ...p }) => ({ id: pointIds.get(key)!, ...p, ...modelMeta('CollectionPoint', at) })));
  await putAll(T.shelter, SHELTERS.map(({ key, ...s }) => ({ id: shelterIds.get(key)!, ...s, contactPhone: '+91 98xxxxxx12', ...modelMeta('Shelter', at) })));
  await putAll(
    T.inventory,
    STOCK.map(([pk, itemType, size, qty]) => ({
      id: randomUUID(), pointId: pointIds.get(pk)!, itemType, size, qtyOnHand: qty, qtyReserved: 0, qtyAvailable: qty, editVersion: 1, ...modelMeta('InventoryItem', at),
    })),
  );
  await putAll(
    T.need,
    NEEDS.map(([sk, itemType, size, qty, priority]) => ({
      id: randomUUID(), shelterId: shelterIds.get(sk)!, itemType, size, qtyRequested: qty, qtyPledged: 0, qtyFulfilled: 0, qtyOpen: qty, priority, status: 'OPEN', editVersion: 1, ...modelMeta('ShelterNeed', at),
    })),
  );
  await transact([eventPut('System', 'demo', 'DemoReset', actor, { points: POINTS.length, shelters: SHELTERS.length })]);
  return ok({ points: POINTS.length, shelters: SHELTERS.length, stockLines: STOCK.length, needs: NEEDS.length }, 'Demo data loaded.');
}
