import { useMemo, useState } from 'react';
import { ACTIVE_CLAIM_STATUSES, itemLabel } from '../../amplify/shared/domain';
import { suggestBundles, type BundleSuggestion } from '../../amplify/shared/planning';
import { command } from '../lib/commands';
import { useStore } from '../lib/store';
import { ClaimCard } from '../components/ClaimCard';
import { LiveMap } from '../components/LiveMap';
import { Empty, km, useAction } from '../components/ui';

export function VolunteerPage() {
  const { me, points, inventory, shelters, needs, claims, loading } = useStore();
  const [pointFilter, setPointFilter] = useState('');
  const mine = claims.filter((c) => c.volunteerId === me?.id);
  const active = mine.filter((c) => ACTIVE_CLAIM_STATUSES.includes(c.status));
  const done = mine.filter((c) => !ACTIVE_CLAIM_STATUSES.includes(c.status)).slice(0, 5);

  const bundles = useMemo(
    () => suggestBundles(pointFilter ? points.filter((p) => p.id === pointFilter) : points, inventory, shelters, needs, { limit: 8 }),
    [points, inventory, shelters, needs, pointFilter],
  );

  return (
    <>
    <LiveMap claims={active} showEta />
    <div className="grid-2">
      <section>
        <h2>My pickups</h2>
        {active.length ? active.map((c) => <ClaimCard key={c.id} claim={c} />) : <Empty>No active pickups. Claim a bundle →</Empty>}
        {done.length > 0 && (
          <>
            <h3 className="muted">Recent</h3>
            {done.map((c) => (
              <ClaimCard key={c.id} claim={c} />
            ))}
          </>
        )}
      </section>

      <section>
        <div className="row between wrap">
          <h2>Ready-to-claim bundles</h2>
          <select value={pointFilter} onChange={(e) => setPointFilter(e.target.value)} aria-label="Filter by collection point">
            <option value="">All collection points</option>
            {points.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <p className="muted small">Matched from live stock and shelter requests, nearest and most urgent first.</p>
        {loading ? <Empty>Loading…</Empty> : bundles.length ? bundles.map((b) => <BundleCard key={b.key} bundle={b} />) : <Empty>Every request is covered right now. 🎉</Empty>}
      </section>
    </div>
    </>
  );
}

function BundleCard({ bundle }: { bundle: BundleSuggestion }) {
  const { busy, run } = useAction();
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(bundle.lines.map((l) => [l.needId, l.qty])));
  const lines = bundle.lines.map((l) => ({ ...l, qty: Math.min(qty[l.needId] ?? l.qty, l.qty) })).filter((l) => l.qty > 0);
  const total = lines.reduce((s, l) => s + l.qty, 0);

  return (
    <article className="card bundle">
      <div className="route">
        <div className="route-stop">
          <span className="dot dot-point" /> <b>{bundle.point.name}</b>
        </div>
        <div className="route-stop">
          <span className="dot dot-shelter" /> <b>{bundle.shelter.name}</b> <span className="muted">· {km(bundle.distanceKm)}</span>
        </div>
      </div>
      <ul className="lines">
        {bundle.lines.map((l) => (
          <li key={l.needId} className="row between">
            <span>{itemLabel(l.itemType, l.size)}</span>
            <span className="qty-input">
              <input
                type="number"
                min={0}
                max={l.qty}
                value={Math.min(qty[l.needId] ?? l.qty, l.qty)}
                onChange={(e) => setQty((q) => ({ ...q, [l.needId]: Math.max(0, Math.min(l.qty, Number(e.target.value) || 0)) }))}
                aria-label={`Quantity of ${itemLabel(l.itemType, l.size)}`}
              />
              <span className="muted small">/ {l.qty}</span>
            </span>
          </li>
        ))}
      </ul>
      <button
        className="btn btn-primary btn-block"
        disabled={!!busy || total === 0}
        onClick={() =>
          run('claim', () =>
            command('claimItems', {
              pointId: bundle.point.id,
              lines: lines.map((l) => ({ inventoryItemId: l.inventoryItemId, needId: l.needId, qty: l.qty })),
            }),
          )
        }
      >
        {busy ? 'Claiming…' : `Claim ${total} items`}
      </button>
    </article>
  );
}
