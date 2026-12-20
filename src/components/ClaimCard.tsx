import type { Claim } from '../../amplify/shared/domain';
import { itemLabel, sumQty } from '../../amplify/shared/domain';
import { command } from '../lib/commands';
import { useStore } from '../lib/store';
import { pendingLabel, useOutbox } from '../lib/outbox';
import { Countdown, StatusPill, km, timeAgo, useAction } from './ui';

/** A volunteer's pickup: route, items, lease timer, and the live reroute banner. */
export function ClaimCard({ claim, showVolunteer = false }: { claim: Claim; showVolunteer?: boolean }) {
  const { pointById, shelterById, me } = useStore();
  const { busy, run } = useAction();
  const point = pointById.get(claim.pointId);
  const stops = [...new Set(claim.lines.map((l) => l.shelterId))].map((id) => shelterById.get(id));
  const mine = me?.id === claim.volunteerId || me?.groups.includes('COORDINATOR');
  const s = claim.rerouteSuggestion;
  const active = claim.status === 'CLAIMED' || claim.status === 'PICKED_UP';
  const pending = useOutbox().filter((e) => e.args.claimId === claim.id);

  return (
    <article className={`card claim ${s ? 'claim-alert' : ''}`}>
      <header className="row between">
        <div>
          <StatusPill status={claim.status} />{' '}
          {claim.status === 'CLAIMED' && <Countdown until={claim.leaseExpiresAt} prefix="pick up within " />}
          {showVolunteer && <span className="muted"> · {claim.volunteerName}</span>}
        </div>
        <span className="muted small">{timeAgo(claim.updatedAt ?? claim.createdAt)}</span>
      </header>
      {pending.length > 0 && (
        <div className="note-offline small" role="status">
          ⏳ {pendingLabel[pending[pending.length - 1].name]}. It will sync when you're back online.
        </div>
      )}

      <div className="route">
        <div className="route-stop">
          <span className="dot dot-point" /> <b>{point?.name ?? 'Collection point'}</b>
          <div className="muted small">{point?.address}</div>
        </div>
        {stops.map((sh, i) => (
          <div className="route-stop" key={sh?.id ?? i}>
            <span className="dot dot-shelter" /> <b>{sh?.name ?? 'Shelter'}</b>
            <div className="muted small">{sh?.address}</div>
          </div>
        ))}
      </div>

      <ul className="lines">
        {claim.lines.map((l) => (
          <li key={`${l.inventoryItemId}:${l.needId}`}>
            <b>{l.qty}×</b> {itemLabel(l.itemType, l.size)}
            {stops.length > 1 && <span className="muted"> → {shelterById.get(l.shelterId)?.name}</span>}
          </li>
        ))}
      </ul>

      {s && active && (
        <div className="reroute" role="alert">
          <div className="reroute-title">⚠ Shelter needs changed mid-route</div>
          <p>{s.reason}</p>
          <p>
            {s.kind === 'MOVE' ? (
              <>
                Take <b>{s.qty}</b> to <b>{shelterById.get(s.toShelterId ?? '')?.name}</b>
                {s.distanceKm != null && <> ({km(s.distanceKm)} away)</>} instead.
              </>
            ) : (
              <>
                Return <b>{s.qty}</b> to the collection point; nobody else needs them right now.
              </>
            )}
          </p>
          {mine && !pending.length && (
            <div className="row gap">
              <button
                className="btn btn-primary"
                disabled={!!busy}
                onClick={() => run('accept', () => command('respondReroute', { claimId: claim.id, suggestionId: s.id, accept: true }))}
              >
                {busy === 'accept' ? 'Updating…' : s.kind === 'MOVE' ? 'Accept new route' : 'OK, return them'}
              </button>
              <button
                className="btn"
                disabled={!!busy}
                onClick={() => run('decline', () => command('respondReroute', { claimId: claim.id, suggestionId: s.id, accept: false }))}
              >
                Keep original
              </button>
            </div>
          )}
        </div>
      )}

      {mine && active && !pending.length && (
        <footer className="row gap">
          {claim.status === 'CLAIMED' && (
            <button className="btn btn-primary" disabled={!!busy} onClick={() => run('pickup', () => command('pickupClaim', { claimId: claim.id }))}>
              {busy === 'pickup' ? 'Saving…' : `I've picked up ${sumQty(claim.lines)} items`}
            </button>
          )}
          {claim.status === 'PICKED_UP' && (
            <button className="btn btn-primary" disabled={!!busy} onClick={() => run('deliver', () => command('deliverClaim', { claimId: claim.id }))}>
              {busy === 'deliver' ? 'Saving…' : 'Mark delivered'}
            </button>
          )}
          <button
            className="btn btn-ghost"
            disabled={!!busy}
            onClick={() => {
              if (confirm(claim.status === 'PICKED_UP' ? 'Cancel and return the items to the collection point?' : 'Release this pickup so others can take it?'))
                run('cancel', () => command('cancelClaim', { claimId: claim.id, reason: 'Volunteer cancelled' }));
            }}
          >
            Cancel
          </button>
        </footer>
      )}
    </article>
  );
}
