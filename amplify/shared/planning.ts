/**
 * Matching / planning strategies. Pure functions, used by the reroute-advisor
 * Lambda and by the React app (bundle suggestions). New strategies (e.g. a
 * Bedrock-powered matcher or an optimiser) implement the same interfaces.
 */
import type { CollectionPoint, InventoryItem, Shelter, ShelterNeed, ClaimLine } from './domain';
import { haversineKm } from './geo';

export const MAX_BUNDLE_QTY_PER_LINE = 25;

export interface BundleSuggestion {
  key: string;
  point: CollectionPoint;
  shelter: Shelter;
  lines: ClaimLine[];
  totalQty: number;
  distanceKm: number;
  score: number;
}

const needIsOpen = (n: ShelterNeed) => n.status !== 'CLOSED' && n.qtyOpen > 0;
const sameItem = (a: { itemType: string; size: string }, b: { itemType: string; size: string }) =>
  a.itemType.toLowerCase() === b.itemType.toLowerCase() && a.size.toLowerCase() === b.size.toLowerCase();

/**
 * Builds ready-to-claim bundles: for every (collection point, shelter) pair,
 * match the shelter's open needs against the point's available stock.
 */
export function suggestBundles(
  points: CollectionPoint[],
  inventory: InventoryItem[],
  shelters: Shelter[],
  needs: ShelterNeed[],
  opts: { limit?: number; maxPerLine?: number } = {},
): BundleSuggestion[] {
  const maxPerLine = opts.maxPerLine ?? MAX_BUNDLE_QTY_PER_LINE;
  const out: BundleSuggestion[] = [];
  for (const point of points) {
    const stock = inventory.filter((i) => i.pointId === point.id && i.qtyAvailable > 0);
    if (!stock.length) continue;
    for (const shelter of shelters) {
      const open = needs.filter((n) => n.shelterId === shelter.id && needIsOpen(n));
      const lines: ClaimLine[] = [];
      let weighted = 0;
      for (const need of open) {
        const item = stock.find((s) => sameItem(s, need));
        if (!item) continue;
        const qty = Math.min(need.qtyOpen, item.qtyAvailable, maxPerLine);
        if (qty <= 0) continue;
        lines.push({
          inventoryItemId: item.id,
          needId: need.id,
          shelterId: shelter.id,
          itemType: need.itemType,
          size: need.size,
          qty,
        });
        weighted += qty * (1 + (need.priority ?? 0));
      }
      if (!lines.length) continue;
      const distanceKm = haversineKm(point, shelter);
      out.push({
        key: `${point.id}:${shelter.id}`,
        point,
        shelter,
        lines,
        totalQty: lines.reduce((s, l) => s + l.qty, 0),
        distanceKm,
        score: weighted / (1 + distanceKm),
      });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 20);
}

export interface RerouteCandidate {
  need: ShelterNeed;
  shelter: Shelter;
}

export interface RerouteChoice {
  need: ShelterNeed;
  shelter: Shelter;
  qty: number;
  distanceKm: number;
}

/** Strategy interface: swap NearestFirstMatcher for an AI/optimiser matcher without touching callers. */
export interface RerouteMatcher {
  readonly name: string;
  pick(origin: Shelter, overPledged: ShelterNeed, qty: number, candidates: RerouteCandidate[]): RerouteChoice | null;
}

export const NearestFirstMatcher: RerouteMatcher = {
  name: 'nearest-first',
  pick(origin, overPledged, qty, candidates) {
    const ranked = candidates
      .filter((c) => c.need.id !== overPledged.id && needIsOpen(c.need) && sameItem(c.need, overPledged))
      .map((c) => ({ ...c, distanceKm: haversineKm(origin, c.shelter) }))
      .sort((a, b) => a.distanceKm - b.distanceKm || (b.need.priority ?? 0) - (a.need.priority ?? 0));
    const best = ranked[0];
    if (!best) return null;
    return { need: best.need, shelter: best.shelter, distanceKm: best.distanceKm, qty: Math.min(qty, best.need.qtyOpen) };
  },
};
