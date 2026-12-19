import { useState } from 'react';
import type { DomainEvent } from '../../amplify/shared/domain';
import { useStore } from '../lib/store';
import { Empty, timeAgo } from '../components/ui';

const ICON: Record<string, string> = {
  ClaimCreated: '🧺', ClaimPickedUp: '🛵', ClaimDelivered: '✅', ClaimCancelled: '↩️', ClaimExpired: '⏱️',
  RerouteSuggested: '🔀', RerouteAccepted: '👍', RerouteDeclined: '✋',
  NeedCreated: '📣', NeedUpdated: '✏️', StockAdded: '📦', StockAdjusted: '📦', DemoReset: '🔄',
};

function describe(e: DomainEvent, names: { point: (id: string) => string; shelter: (id: string) => string }): string {
  const p = (e.payload ?? {}) as Record<string, any>;
  const who = e.actorName ?? 'Someone';
  switch (e.type) {
    case 'ClaimCreated': return `${who} claimed ${p.totalQty} items at ${names.point(p.pointId)}`;
    case 'ClaimPickedUp': return `${who} picked up ${p.totalQty} items`;
    case 'ClaimDelivered': return `${who} delivered ${p.totalQty} items`;
    case 'ClaimCancelled': return `${who} cancelled a pickup`;
    case 'ClaimExpired': return `Pickup expired; items released back to stock`;
    case 'RerouteSuggested': return `Reroute suggested: ${p.suggestion?.qty} items ${p.suggestion?.kind === 'MOVE' ? `→ ${names.shelter(p.suggestion?.toShelterId)}` : 'back to the collection point'}`;
    case 'RerouteAccepted': return `${who} accepted a reroute (${p.qty} items)`;
    case 'RerouteDeclined': return `${who} kept the original route`;
    case 'NeedCreated': return `${names.shelter(p.shelterId)} requested ${p.qtyRequested} ${p.itemType} (${p.size})`;
    case 'NeedUpdated': return `${names.shelter(p.shelterId)} changed ${p.itemType} (${p.size}) from ${p.before} to ${p.after}${p.status === 'CLOSED' ? ' and closed it' : ''}`;
    case 'StockAdded': return `${who} logged ${p.qtyOnHand} ${p.itemType} (${p.size}) at ${names.point(p.pointId)}`;
    case 'StockAdjusted': return `${who} set ${p.itemType} (${p.size}) at ${names.point(p.pointId)} to ${p.after}`;
    case 'DemoReset': return `Demo data loaded`;
    default: return e.type;
  }
}

/** Audit trail straight from the append-only EventLog (the transactional outbox). */
export function ActivityPage() {
  const { events, pointById, shelterById } = useStore();
  const [filter, setFilter] = useState('');
  const names = { point: (id: string) => pointById.get(id)?.name ?? 'a point', shelter: (id: string) => shelterById.get(id)?.name ?? 'a shelter' };
  const shown = filter ? events.filter((e) => e.aggregateType === filter) : events;
  return (
    <div>
      <div className="row between wrap">
        <h2>Activity &amp; audit trail</h2>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter events">
          <option value="">Everything</option>
          <option value="Claim">Pickups</option>
          <option value="ShelterNeed">Shelter requests</option>
          <option value="InventoryItem">Stock</option>
        </select>
      </div>
      <p className="muted small">Every change is written to an append-only log in the same transaction as the change itself.</p>
      {shown.length ? (
        <ol className="timeline">
          {shown.map((e) => (
            <li key={e.id}>
              <span className="tl-icon">{ICON[e.type] ?? '•'}</span>
              <div>
                <div>{describe(e, names)}</div>
                <div className="muted small">
                  {timeAgo(e.at)} · <code>{e.type}</code>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <Empty>No activity yet.</Empty>
      )}
    </div>
  );
}
