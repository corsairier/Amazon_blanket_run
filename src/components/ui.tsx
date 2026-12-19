import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { OpResult } from '../../amplify/shared/domain';

// ---------- toasts ----------
type Toast = { id: number; kind: 'ok' | 'warn' | 'err'; text: string };
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 7000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Run a command with a busy flag and a toast for the outcome. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<OpResult<T>>, onOk?: (r: OpResult<T>) => void) => {
      setBusy(key);
      try {
        const r = await fn();
        if (r.ok) {
          if (r.message) toast('ok', r.message);
          onOk?.(r);
        } else {
          toast(r.code === 'CONFLICT' || r.code === 'VERSION_CONFLICT' || r.code === 'LIMIT_REACHED' ? 'warn' : 'err', r.message ?? r.code);
        }
        return r;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}

// ---------- small presentational pieces ----------
export function Countdown({ until, prefix = '' }: { until?: string | null; prefix?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!until) return null;
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return <span className="pill pill-err">expired</span>;
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return (
    <span className={`pill ${m < 5 ? 'pill-warn' : 'pill-muted'}`}>
      {prefix}
      {m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(s).padStart(2, '0')}`}
    </span>
  );
}

const STATUS_CLASS: Record<string, string> = {
  CLAIMED: 'pill-info',
  PICKED_UP: 'pill-warn',
  DELIVERED: 'pill-ok',
  CANCELLED: 'pill-muted',
  EXPIRED: 'pill-err',
};
export const StatusPill = ({ status }: { status: string }) => (
  <span className={`pill ${STATUS_CLASS[status] ?? 'pill-muted'}`}>{status.replace('_', ' ').toLowerCase()}</span>
);

/** Need progress: fulfilled (solid) + pledged (striped) out of requested. */
export function NeedBar({ requested, pledged, fulfilled }: { requested: number; pledged: number; fulfilled: number }) {
  const total = Math.max(requested, pledged + fulfilled, 1);
  const pct = (n: number) => `${(Math.max(0, n) / total) * 100}%`;
  const over = pledged + fulfilled - requested;
  return (
    <div className="needbar" title={`${fulfilled} delivered · ${pledged} on the way · ${requested} requested`}>
      <div className="needbar-fill" style={{ width: pct(fulfilled) }} />
      <div className="needbar-pledged" style={{ width: pct(pledged) }} />
      {over > 0 && <div className="needbar-over" style={{ left: pct(requested), width: pct(over) }} />}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export const km = (d?: number | null) => (d == null ? '' : d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`);

export const timeAgo = (iso?: string | null) => {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.max(s, 0)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};
