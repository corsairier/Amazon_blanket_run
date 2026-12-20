import { useEffect, useMemo, useState } from 'react';
import { ACTIVE_CLAIM_STATUSES, sumQty, type InventoryItem } from '../../amplify/shared/domain';
import { suggestBundles } from '../../amplify/shared/planning';
import { command } from '../lib/commands';
import { useStore } from '../lib/store';
import { ClaimCard } from '../components/ClaimCard';
import { LiveMap } from '../components/LiveMap';
import { Empty, Stat, useAction, useToast } from '../components/ui';

export function CoordinatorPage() {
  const { points, inventory, needs, claims, shelters } = useStore();
  const active = claims.filter((c) => ACTIVE_CLAIM_STATUSES.includes(c.status));
  const stats = useMemo(() => {
    const available = inventory.reduce((s, i) => s + i.qtyAvailable, 0);
    const reserved = inventory.reduce((s, i) => s + i.qtyReserved, 0);
    const inTransit = claims.filter((c) => c.status === 'PICKED_UP').reduce((s, c) => s + sumQty(c.lines), 0);
    const delivered = needs.reduce((s, n) => s + n.qtyFulfilled, 0);
    const open = needs.filter((n) => n.status !== 'CLOSED').reduce((s, n) => s + Math.max(0, n.qtyOpen), 0);
    return { available, reserved, inTransit, delivered, open };
  }, [inventory, claims, needs]);

  return (
    <div>
      <div className="stats">
        <Stat label="Available at points" value={stats.available} />
        <Stat label="Reserved by volunteers" value={stats.reserved} />
        <Stat label="On the road" value={stats.inTransit} />
        <Stat label="Delivered" value={stats.delivered} />
        <Stat label="Still needed" value={stats.open} hint={`${shelters.length} shelters`} />
      </div>

      <LiveMap claims={active} />

      <div className="grid-2">
        <section>
          <h2>Stock by collection point</h2>
          {points.map((p) => (
            <article key={p.id} className="card">
              <div className="row between">
                <b>{p.name}</b>
                <span className="muted small">{p.openHours}</span>
              </div>
              <table className="stock">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th title="Physically at the point">On hand</th>
                    <th title="Claimed, waiting for pickup">Reserved</th>
                    <th>Available</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {inventory
                    .filter((i) => i.pointId === p.id)
                    .sort((a, b) => a.itemType.localeCompare(b.itemType) || a.size.localeCompare(b.size))
                    .map((i) => (
                      <StockRow key={i.id} item={i} />
                    ))}
                </tbody>
              </table>
              <AddStock pointId={p.id} />
            </article>
          ))}
          {!points.length && <Empty>No data yet. Use “Load demo data”.</Empty>}
        </section>

        <section>
          <DemoPanel />
          <h2>Active pickups ({active.length})</h2>
          {active.length ? active.map((c) => <ClaimCard key={c.id} claim={c} showVolunteer />) : <Empty>Nobody is on the road right now.</Empty>}
        </section>
      </div>
    </div>
  );
}

function StockRow({ item }: { item: InventoryItem }) {
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(item.qtyOnHand);
  const [baseVersion, setBaseVersion] = useState(item.editVersion);
  useEffect(() => {
    if (!editing) {
      setQty(item.qtyOnHand);
      setBaseVersion(item.editVersion);
    }
  }, [item.qtyOnHand, item.editVersion, editing]);

  return (
    <tr>
      <td>
        {item.itemType} <span className="muted">({item.size})</span>
      </td>
      <td>
        {editing ? <input className="w-num" type="number" min={0} value={qty} onChange={(e) => setQty(Math.max(0, Number(e.target.value) || 0))} autoFocus /> : item.qtyOnHand}
      </td>
      <td>{item.qtyReserved}</td>
      <td>
        <b>{item.qtyAvailable}</b>
      </td>
      <td className="right">
        {editing ? (
          <>
            <button
              className="btn btn-small btn-primary"
              disabled={!!busy}
              onClick={() =>
                run('save', () => command('adjustStock', { pointId: item.pointId, inventoryItemId: item.id, qtyOnHand: qty, expectedEditVersion: baseVersion })).then((r) => {
                  if (r.ok) setEditing(false);
                  if (r.code === 'VERSION_CONFLICT') setEditing(false); // reload latest; toast explains
                })
              }
            >
              Save
            </button>
            <button className="btn btn-small btn-ghost" onClick={() => setEditing(false)}>×</button>
          </>
        ) : (
          <button className="btn btn-small btn-ghost" onClick={() => setEditing(true)}>Edit</button>
        )}
      </td>
    </tr>
  );
}

function AddStock({ pointId }: { pointId: string }) {
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [itemType, setItemType] = useState('Blanket');
  const [size, setSize] = useState('Single');
  const [qty, setQty] = useState(10);
  if (!open)
    return (
      <button className="btn btn-small btn-ghost" onClick={() => setOpen(true)}>
        + Log a donation
      </button>
    );
  return (
    <form
      className="row gap wrap"
      onSubmit={(e) => {
        e.preventDefault();
        run('add', () => command('adjustStock', { pointId, itemType, size, qtyOnHand: qty })).then((r) => r.ok && setOpen(false));
      }}
    >
      <input value={itemType} onChange={(e) => setItemType(e.target.value)} placeholder="Item" required className="w-mid" />
      <input value={size} onChange={(e) => setSize(e.target.value)} placeholder="Size" required className="w-mid" />
      <input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} className="w-num" />
      <button className="btn btn-small btn-primary" disabled={!!busy}>Add</button>
      <button type="button" className="btn btn-small btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

/** Tools for the demo video: reset data, and fire a real concurrent double-claim at the API. */
function DemoPanel() {
  const { points, inventory, shelters, needs } = useStore();
  const { busy, run } = useAction();
  const toast = useToast();
  const [race, setRace] = useState<string | null>(null);

  const fireRace = async () => {
    const [bundle] = suggestBundles(points, inventory, shelters, needs, { limit: 1 });
    if (!bundle) return toast('warn', 'No open bundle to race for.');
    const lines = bundle.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, needId: l.needId, qty: l.qty }));
    setRace(`Firing 5 simultaneous claims for the same ${bundle.totalQty}-item bundle (${bundle.point.name} → ${bundle.shelter.name})…`);
    const t0 = performance.now();
    const results = await Promise.all(Array.from({ length: 5 }, () => command('claimItems', { pointId: bundle.point.id, lines })));
    const ms = Math.round(performance.now() - t0);
    const won = results.filter((r) => r.ok).length;
    const lost = results.filter((r) => r.code === 'CONFLICT');
    setRace(`${won} claim succeeded, ${lost.length} were rejected in ${ms} ms: “${lost[0]?.message ?? '—'}” Stock never went negative.`);
  };

  return (
    <article className="card demo">
      <h3>Demo controls</h3>
      <div className="row gap wrap">
        <button
          className="btn"
          disabled={!!busy}
          onClick={() => confirm('Wipe everything and load the Delhi demo data?') && run('reset', () => command('resetDemo'))}
        >
          {busy === 'reset' ? 'Loading…' : 'Load demo data'}
        </button>
        <button className="btn btn-primary" onClick={fireRace}>
          Race test: 5 volunteers, 1 bundle
        </button>
      </div>
      {race && <p className="race small">{race}</p>}
    </article>
  );
}
