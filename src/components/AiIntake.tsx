import { useState } from 'react';
import { ITEM_TYPES, SIZES, type ParsedNeed } from '../../amplify/shared/intake';
import { client, parseJson } from '../lib/client';
import { command } from '../lib/commands';
import { useStore } from '../lib/store';
import { useToast } from './ui';

type Row = ParsedNeed & { key: string };

/**
 * "Just tell us what you need": staff type (or paste a WhatsApp message), Amazon Bedrock
 * turns it into structured requests, staff check them, then they're posted through
 * the normal upsertNeed command. The AI never writes data itself.
 */
export function AiIntake({ shelterId }: { shelterId: string }) {
  const { needs } = useStore();
  const toast = useToast();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [busy, setBusy] = useState<'read' | 'post' | null>(null);

  const read = async () => {
    setBusy('read');
    try {
      const res = await client.queries.parseNeedRequest({ text });
      const r = res.data;
      if (!r || res.errors?.length) return toast('err', res.errors?.[0]?.message ?? 'Could not read that message.');
      const d = parseJson<{ needs: ParsedNeed[]; source: string }>(r.data);
      if (!r.ok || !d?.needs.length) return toast('warn', r.message ?? 'No items found.');
      setRows(d.needs.map((n) => ({ ...n, key: crypto.randomUUID() })));
      setSource(d.source);
    } catch (e) {
      toast('err', `Network problem: ${String((e as Error).message ?? e)}`);
    } finally {
      setBusy(null);
    }
  };

  const existing = (r: Row) => needs.find((n) => n.shelterId === shelterId && n.status !== 'CLOSED' && n.itemType === r.itemType && n.size === r.size);

  const post = async () => {
    if (!rows?.length) return;
    setBusy('post');
    let okCount = 0;
    const problems: string[] = [];
    for (const r of rows) {
      const cur = existing(r);
      const res = await command('upsertNeed', {
        ...(cur ? { needId: cur.id, expectedEditVersion: cur.editVersion } : {}),
        shelterId,
        itemType: r.itemType,
        size: r.size,
        qtyRequested: (cur?.qtyRequested ?? 0) + r.qty,
        priority: Math.max(cur?.priority ?? 0, r.urgent ? 2 : 0),
        note: r.note,
      });
      if (res.ok) okCount++;
      else problems.push(`${r.itemType} (${r.size}): ${res.message ?? res.code}`);
    }
    setBusy(null);
    if (okCount) toast('ok', `Posted ${okCount} request${okCount === 1 ? '' : 's'}. Volunteers can see them now.`);
    if (problems.length) toast('warn', problems.join(' · '));
    else {
      setRows(null);
      setText('');
    }
  };

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs!.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <div className="card form intake">
      <h3>
        Tell us what you need <span className="badge-ai">AI · Amazon Bedrock</span>
      </h3>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Cold wave tonight! Need 30 blankets, 10 jackets for kids and 20 pairs of socks"
        maxLength={1500}
        aria-label="Describe what you need"
      />
      <button className="btn" disabled={text.trim().length < 3 || !!busy} onClick={read}>
        {busy === 'read' ? 'Reading…' : 'Read my message'}
      </button>

      {rows && (
        <>
          <p className="muted small">
            Check these before posting{source === 'rules' ? ' (read by the backup parser)' : ''}:
          </p>
          {rows.map((r) => {
            const cur = existing(r);
            return (
              <div key={r.key}>
                <div className="intake-row">
                  <select value={r.itemType} onChange={(e) => update(r.key, { itemType: e.target.value })} aria-label="Item">
                    {ITEM_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                  <select value={r.size} onChange={(e) => update(r.key, { size: e.target.value })} aria-label="Size">
                    {SIZES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                  <input type="number" min={1} value={r.qty} onChange={(e) => update(r.key, { qty: Math.max(1, Number(e.target.value) || 1) })} aria-label="Quantity" />
                  <button className="btn btn-small btn-ghost" onClick={() => setRows((rs) => rs!.filter((x) => x.key !== r.key))} aria-label="Remove">✕</button>
                </div>
                <div className="muted small intake-meta">
                  <label className="row">
                    <input type="checkbox" checked={r.urgent} onChange={(e) => update(r.key, { urgent: e.target.checked })} /> urgent
                  </label>
                  {cur && <> · adds to your existing request ({cur.qtyRequested} → {cur.qtyRequested + r.qty})</>}
                  {r.note && <> · {r.note}</>}
                </div>
              </div>
            );
          })}
          <button className="btn btn-primary" disabled={!rows.length || !!busy} onClick={post}>
            {busy === 'post' ? 'Posting…' : `Post ${rows.length} request${rows.length === 1 ? '' : 's'}`}
          </button>
        </>
      )}
    </div>
  );
}
