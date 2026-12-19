/**
 * Reacts to "a shelter lowered its request" (NeedUpdated with delta < 0, via
 * EventBridge). If the need is now over-pledged, it finds the active claims
 * heading there and attaches a reroute suggestion to each: drop the surplus at
 * the nearest shelter that still needs the same item, or return it.
 *
 * Safe under at-least-once delivery: a claim only gets a suggestion if it has
 * none (conditional write), and the need is re-read so we act on the truth.
 */
import { randomUUID } from 'node:crypto';
import type { EventBridgeEvent } from 'aws-lambda';
import type { Claim, RerouteSuggestion, Shelter, ShelterNeed } from '../../shared/domain';
import { T, INDEX, getItem, logger, metrics, queryAll, scanAll, transact, TxFailed, nowIso } from '../../shared/ddb';
import { eventPut, SYSTEM_ACTOR } from '../../shared/events';
import { NearestFirstMatcher, type RerouteMatcher } from '../../shared/planning';

// Strategy seam: plug in a Bedrock / optimiser matcher here (Tier 3).
const matcher: RerouteMatcher = NearestFirstMatcher;

type Detail = { aggregateId: string; payload: { delta?: number } };

export const handler = async (event: EventBridgeEvent<'NeedUpdated', Detail>) => {
  const needId = event.detail.aggregateId;
  const need = await getItem<ShelterNeed>(T.need, needId);
  if (!need) return;
  let overflow = -need.qtyOpen;
  if (overflow <= 0) {
    logger.info('need not over-pledged, nothing to do', { needId, qtyOpen: need.qtyOpen });
    return;
  }

  const [claimed, inTransit, shelters, allNeeds] = await Promise.all(
    [
      ...['CLAIMED', 'PICKED_UP'].map((status) =>
        queryAll<Claim>({
          TableName: T.claim,
          IndexName: INDEX.claimByStatusLease,
          KeyConditionExpression: '#st = :s',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: { ':s': status },
        }),
      ),
      scanAll<Shelter>(T.shelter),
      scanAll<ShelterNeed>(T.need),
    ] as const,
  ) as unknown as [Claim[], Claim[], Shelter[], ShelterNeed[]];

  const shelterById = new Map(shelters.map((s) => [s.id, s]));
  const origin = shelterById.get(need.shelterId);
  if (!origin) return;
  const candidates = allNeeds
    .filter((n) => shelterById.has(n.shelterId))
    .map((n) => ({ need: n, shelter: shelterById.get(n.shelterId)! }));

  // Not-yet-picked-up claims are cheapest to change; newest first so earliest volunteers keep their plan.
  const affected = [...claimed, ...inTransit]
    .filter((c) => !c.rerouteSuggestion && c.lines.some((l) => l.needId === needId))
    .sort((a, b) => (a.status === b.status ? (b.createdAt ?? '').localeCompare(a.createdAt ?? '') : a.status === 'CLAIMED' ? -1 : 1));

  for (const claim of affected) {
    if (overflow <= 0) break;
    const line = claim.lines.find((l) => l.needId === needId)!;
    const qty = Math.min(overflow, line.qty);
    const choice = matcher.pick(origin, need, qty, candidates);

    const suggestion: RerouteSuggestion = choice
      ? {
          id: randomUUID(),
          kind: 'MOVE',
          fromNeedId: needId,
          fromShelterId: need.shelterId,
          toNeedId: choice.need.id,
          toShelterId: choice.shelter.id,
          inventoryItemId: line.inventoryItemId,
          qty: choice.qty,
          distanceKm: Math.round(choice.distanceKm * 10) / 10,
          reason: `${origin.name} now needs fewer ${need.itemType} (${need.size}). ${choice.shelter.name} still needs ${choice.need.qtyOpen}.`,
          createdAt: nowIso(),
        }
      : {
          id: randomUUID(),
          kind: 'RETURN',
          fromNeedId: needId,
          fromShelterId: need.shelterId,
          inventoryItemId: line.inventoryItemId,
          qty,
          reason: `${origin.name} now needs fewer ${need.itemType} (${need.size}) and no other shelter needs them right now.`,
          createdAt: nowIso(),
        };

    try {
      await transact([
        {
          Update: {
            TableName: T.claim,
            Key: { id: claim.id },
            UpdateExpression: 'SET rerouteSuggestion = :s, updatedAt = :now ADD version :one',
            ConditionExpression: 'version = :v AND attribute_not_exists(rerouteSuggestion)',
            ExpressionAttributeValues: { ':s': suggestion, ':now': nowIso(), ':one': 1, ':v': claim.version },
          },
        },
        eventPut('Claim', claim.id, 'RerouteSuggested', SYSTEM_ACTOR, { volunteerId: claim.volunteerId, suggestion, matcher: matcher.name }),
      ]);
      overflow -= suggestion.qty;
      metrics.addMetric('ReroutesSuggested', 'Count', 1);
      if (choice) {
        // Don't send two volunteers to fill the same remaining gap.
        choice.need.qtyOpen -= suggestion.qty;
      }
    } catch (e) {
      if (e instanceof TxFailed) {
        logger.info('claim changed concurrently; skipping', { claimId: claim.id });
        continue;
      }
      throw e;
    }
  }
  metrics.publishStoredMetrics();
};
