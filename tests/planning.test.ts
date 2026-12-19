import { describe, expect, it } from 'vitest';
import { NearestFirstMatcher, suggestBundles } from '../amplify/shared/planning';
import { haversineKm } from '../amplify/shared/geo';
import { totalsBy } from '../amplify/shared/claim-tx';
import type { InventoryItem, Shelter, ShelterNeed } from '../amplify/shared/domain';

const point = { id: 'p1', name: 'Hall', lat: 28.5677, lng: 77.2433 };
const near: Shelter = { id: 's1', name: 'Near', lat: 28.588, lng: 77.256 };
const far: Shelter = { id: 's2', name: 'Far', lat: 28.7158, lng: 77.1169 };
const inv = (o: Partial<InventoryItem>): InventoryItem => ({ id: 'i1', pointId: 'p1', itemType: 'Blanket', size: 'Single', qtyOnHand: 10, qtyReserved: 0, qtyAvailable: 10, editVersion: 1, ...o });
const need = (o: Partial<ShelterNeed>): ShelterNeed => ({ id: 'n1', shelterId: 's1', itemType: 'Blanket', size: 'Single', qtyRequested: 5, qtyPledged: 0, qtyFulfilled: 0, qtyOpen: 5, editVersion: 1, ...o });

describe('haversineKm', () => {
  it('Lajpat Nagar -> Sarai Kale Khan is a few km', () => {
    const d = haversineKm(point, near);
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(4);
  });
});

describe('suggestBundles', () => {
  it('caps a line at min(open need, available stock)', () => {
    const [b] = suggestBundles([point], [inv({ qtyAvailable: 3 })], [near], [need({ qtyOpen: 5 })]);
    expect(b.lines[0].qty).toBe(3);
    expect(b.totalQty).toBe(3);
  });

  it('ignores closed and over-pledged needs, case-insensitively matches items', () => {
    const out = suggestBundles(
      [point],
      [inv({ itemType: 'blanket', size: 'single' })],
      [near],
      [need({ id: 'a', status: 'CLOSED' }), need({ id: 'b', qtyOpen: -2 })],
    );
    expect(out).toHaveLength(0);
  });

  it('ranks the nearer shelter first', () => {
    const out = suggestBundles([point], [inv({})], [far, near], [need({ id: 'nf', shelterId: 's2' }), need({ id: 'nn', shelterId: 's1' })]);
    expect(out[0].shelter.id).toBe('s1');
  });
});

describe('NearestFirstMatcher', () => {
  it('picks the nearest open matching need and caps qty', () => {
    const over = need({ id: 'over', qtyOpen: -10 });
    const choice = NearestFirstMatcher.pick(near, over, 10, [
      { need: need({ id: 'x', shelterId: 's2', qtyOpen: 4 }), shelter: far },
      { need: need({ id: 'y', shelterId: 's3', itemType: 'Jacket', qtyOpen: 50 }), shelter: { ...near, id: 's3' } },
      { need: over, shelter: near },
    ]);
    expect(choice?.need.id).toBe('x');
    expect(choice?.qty).toBe(4);
  });

  it('returns null when nobody needs it', () => {
    expect(NearestFirstMatcher.pick(near, need({ qtyOpen: -3 }), 3, [])).toBeNull();
  });
});

describe('totalsBy', () => {
  it('aggregates duplicate items so a transaction touches each item once', () => {
    const lines = [
      { inventoryItemId: 'i1', needId: 'n1', shelterId: 's1', itemType: 'B', size: 'S', qty: 2 },
      { inventoryItemId: 'i1', needId: 'n2', shelterId: 's2', itemType: 'B', size: 'S', qty: 3 },
    ];
    expect(totalsBy(lines, 'inventoryItemId').get('i1')).toBe(5);
    expect(totalsBy(lines, 'needId').size).toBe(2);
  });
});
