import { useEffect, useState } from 'react';
import type { ShelterNeed } from '../../amplify/shared/domain';
import { command } from '../lib/commands';
import { useStore } from '../lib/store';
import { Empty, NeedBar, useAction } from '../components/ui';
import { AiIntake } from '../components/AiIntake';
import { ITEM_TYPES } from '../../amplify/shared/intake';


export function ShelterPage() {
  const { shelters, needs, claims } = useStore();
  const [shelterId, setShelterId] = useState(() => localStorage.getItem('br.shelter') ?? '');
  useEffect(() => {
    if (!shelterId && shelters[0]) setShelterId(shelters[0].id);
  }, [shelters, shelterId]);
  useEffect(() => {
    if (shelterId) localStorage.setItem('br.shelter', shelterId);
  }, [shelterId]);

  const shelter = shelters.find((s) => s.id === shelterId);
  const mine = needs.filter((n) => n.shelterId === shelterId).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.itemType.localeCompare(b.itemType));
  const incoming = claims.filter((c) => (c.status === 'CLAIMED' || c.status === 'PICKED_UP') && c.lines.some((l) => l.shelterId === shelterId));

  return (
    <div>
      <div className="row between wrap">
        <h2>Shelter requests</h2>
        <select value={shelterId} onChange={(e) => setShelterId(e.target.value)} aria-label="Shelter">
          {shelters.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>
      {shelter && (
        <p className="muted">
          {shelter.address} · capacity {shelter.capacity ?? '—'} · {incoming.length} volunteer{incoming.length === 1 ? '' : 's'} on the way
        </p>
      )}

      <div className="grid-2">
        <section>
          {mine.length ? mine.map((n) => <NeedRow key={n.id} need={n} />) : <Empty>No requests yet. Add what you need below.</Empty>}
        </section>
        <section>
          {shelterId && <AiIntake shelterId={shelterId} />}
          {shelterId && <NewNeed shelterId={shelterId} />}
        </section>
      </div>
    </div>
  );
}

function NeedRow({ need }: { need: ShelterNeed }) {
  const { busy, run } = useAction();
  const [qty, setQty] = useState(need.qtyRequested);
  // The version we started editing from. Live updates refresh the numbers, but we keep
  // the base version until the user saves, so a concurrent human edit is detected.
  const [baseVersion, setBaseVersion] = useState(need.editVersion);
  const [conflict, setConflict] = useState<string | null>(null);
  const dirty = qty !== need.qtyRequested;

  useEffect(() => {
    if (!dirty) {
      setQty(need.qtyRequested);
      setBaseVersion(need.editVersion);
    }
  }, [need.qtyRequested, need.editVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (close = false) =>
    run(
      'save',
      () =>
        command('upsertNeed', {
          needId: need.id,
          shelterId: need.shelterId,
          itemType: need.itemType,
          size: need.size,
          qtyRequested: qty,
          priority: need.priority ?? 0,
          close,
          expectedEditVersion: baseVersion,
        }),
      () => setConflict(null),
    ).then((r) => {
      if (r.code === 'VERSION_CONFLICT') {
        const cur = (r.data as { current?: ShelterNeed } | null)?.current;
        setConflict(`Someone else changed this to ${cur?.qtyRequested ?? '?'} a moment ago.`);
      }
    });

  const closed = need.status === 'CLOSED';
  return (
    <article className={`card need ${closed ? 'need-closed' : ''}`}>
      <div className="row between">
        <div>
          <b>{need.itemType}</b> <span className="muted">({need.size})</span>
          {(need.priority ?? 0) >= 2 && <span className="pill pill-err">urgent</span>}
          {closed && <span className="pill pill-muted">closed</span>}
        </div>
        <div className="muted small">
          {need.qtyFulfilled} delivered · {need.qtyPledged} on the way · <b>{Math.max(0, need.qtyOpen)}</b> still needed
        </div>
      </div>
      <NeedBar requested={need.qtyRequested} pledged={need.qtyPledged} fulfilled={need.qtyFulfilled} />
      {need.qtyOpen < 0 && <div className="note-warn small">{-need.qtyOpen} more than you need are on the way, so volunteers are being rerouted.</div>}
      <div className="row gap wrap">
        <label className="row gap">
          Need
          <input type="number" min={0} value={qty} onChange={(e) => setQty(Math.max(0, Number(e.target.value) || 0))} className="w-num" />
        </label>
        <button className="btn btn-primary" disabled={!dirty || !!busy} onClick={() => save(false)}>
          {busy ? 'Saving…' : 'Update'}
        </button>
        {!closed ? (
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => save(true)}>Close request</button>
        ) : (
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => save(false)}>Reopen</button>
        )}
      </div>
      {conflict && (
        <div className="conflict" role="alert">
          {conflict}{' '}
          <button
            className="btn btn-small"
            onClick={() => {
              setQty(need.qtyRequested);
              setBaseVersion(need.editVersion);
              setConflict(null);
            }}
          >
            Load latest
          </button>
        </div>
      )}
    </article>
  );
}

function NewNeed({ shelterId }: { shelterId: string }) {
  const { busy, run } = useAction();
  const [itemType, setItemType] = useState('Blanket');
  const [size, setSize] = useState('Single');
  const [qty, setQty] = useState(10);
  const [urgent, setUrgent] = useState(false);
  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault();
        run('add', () => command('upsertNeed', { shelterId, itemType, size, qtyRequested: qty, priority: urgent ? 2 : 0 }));
      }}
    >
      <h3>Or add one item</h3>
      <label>
        Item
        <input list="item-types" value={itemType} onChange={(e) => setItemType(e.target.value)} required />
        <datalist id="item-types">
          {ITEM_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </label>
      <label>
        Size
        <input value={size} onChange={(e) => setSize(e.target.value)} placeholder="Single / Kids / Adult M…" required />
      </label>
      <label>
        Quantity
        <input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
      </label>
      <label className="row gap">
        <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Urgent (cold wave tonight)
      </label>
      <button className="btn btn-primary" disabled={!!busy}>{busy ? 'Posting…' : 'Post request'}</button>
    </form>
  );
}
