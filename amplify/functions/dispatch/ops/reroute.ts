import type { ClaimLine, ShelterNeed } from '../../../shared/domain';
import { T, getItem, metrics, type TxItem } from '../../../shared/ddb';
import { DomainError, assert, ok } from '../../../shared/errors';
import { eventPut, type Actor } from '../../../shared/events';
import { claimTransition, pledgeNeed, releaseReservation, returnStock, unpledgeNeed } from '../../../shared/claim-tx';
import { loadClaim, runClaimTx } from './claims';

export interface RespondRerouteInput {
  claimId: string;
  suggestionId: string;
  accept: boolean;
}

/**
 * Volunteer answers a live reroute suggestion. Accepting a MOVE shifts the
 * pledge from the over-supplied need to the new one in a single transaction;
 * the new shelter's remaining need is re-checked atomically, so if it filled
 * up in the meantime the volunteer gets a clear conflict instead of a wasted trip.
 */
export async function respondReroute(input: RespondRerouteInput, actor: Actor) {
  const claim = await loadClaim(input.claimId);
  assert(claim.volunteerId === actor.id || actor.groups.includes('COORDINATOR'), 'FORBIDDEN', 'This is not your claim');
  const s = claim.rerouteSuggestion;
  assert(s && s.id === input.suggestionId, 'INVALID_STATE', 'This suggestion is no longer active');
  assert(claim.status === 'CLAIMED' || claim.status === 'PICKED_UP', 'INVALID_STATE', `Claim is ${claim.status}`);

  if (!input.accept) {
    await runClaimTx([
      claimTransition(claim, {}, ['rerouteSuggestion']),
      eventPut('Claim', claim.id, 'RerouteDeclined', actor, { suggestion: s }),
    ]);
    metrics.addMetric('ReroutesDeclined', 'Count', 1);
    return ok({ ...claim, rerouteSuggestion: null, version: claim.version + 1 }, 'Keeping the original route.');
  }

  const idx = claim.lines.findIndex((l) => l.needId === s.fromNeedId && l.inventoryItemId === s.inventoryItemId);
  assert(idx >= 0, 'INVALID_STATE', 'The line this suggestion refers to is gone');
  const line = claim.lines[idx];
  const qty = Math.min(s.qty, line.qty);

  const lines: ClaimLine[] = claim.lines.map((l) => ({ ...l }));
  lines[idx].qty -= qty;

  const tx: TxItem[] = [unpledgeNeed(s.fromNeedId, qty)];
  if (s.kind === 'MOVE') {
    assert(s.toNeedId && s.toShelterId, 'VALIDATION', 'Suggestion has no destination');
    const toNeed = await getItem<ShelterNeed>(T.need, s.toNeedId);
    assert(toNeed, 'NOT_FOUND', 'The new shelter request no longer exists');
    tx.push(pledgeNeed(s.toNeedId, qty));
    const existing = lines.find((l) => l.needId === s.toNeedId && l.inventoryItemId === line.inventoryItemId);
    if (existing) existing.qty += qty;
    else lines.push({ ...line, needId: s.toNeedId, shelterId: s.toShelterId, qty });
  } else {
    tx.push(claim.status === 'PICKED_UP' ? returnStock(line.inventoryItemId, qty) : releaseReservation(line.inventoryItemId, qty));
  }

  const remaining = lines.filter((l) => l.qty > 0);
  const set: Record<string, unknown> = { lines: remaining };
  if (!remaining.length) set.status = 'CANCELLED';
  tx.push(claimTransition(claim, set, ['rerouteSuggestion']));
  tx.push(eventPut('Claim', claim.id, 'RerouteAccepted', actor, { suggestion: s, qty, lines: remaining }));

  try {
    await runClaimTx(tx);
  } catch (e) {
    if (e instanceof DomainError && s.kind === 'MOVE') {
      throw new DomainError('CONFLICT', 'That shelter filled up a moment ago. Keep your route or wait for a new suggestion.', e.data);
    }
    throw e;
  }
  metrics.addMetric('ReroutesAccepted', 'Count', 1);
  return ok({ ...claim, ...set, rerouteSuggestion: null, version: claim.version + 1 }, s.kind === 'MOVE' ? `Rerouted ${qty} items.` : `Return ${qty} items to the collection point.`);
}
