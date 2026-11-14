import { useAudit } from '../lib/queries';
import { formatTimestamp } from '../lib/time';
import type { AuditEntry } from '../lib/types';
import { Spinner } from './ui';

const IGNORED = new Set(['updated_at', 'updated_by', 'version', 'created_at', 'created_by', 'password_hash', 'token_version']);

const ACTION_LABEL: Record<string, string> = {
  create: 'Created',
  update: 'Edited',
  delete: 'Removed',
  cancel: 'Cancelled',
  restore: 'Restored',
  reschedule: 'Rescheduled',
  auto_create: 'Auto-added',
  auto_update: 'Auto-synced',
  auto_delete: 'Auto-removed',
  permissions: 'Permissions',
  reset_password: 'Password reset',
  bulk_create: 'Imported',
  seed: 'Seed',
  login: 'Signed in',
  logout: 'Signed out',
  login_failed: 'Failed sign-in',
  login_blocked: 'Blocked sign-in',
  password_change: 'Password changed',
};

export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a;

function fmt(v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && v.length > 80) return `${v.slice(0, 80)}…`;
  return String(v);
}

export function Diff({ entry }: { entry: AuditEntry }) {
  if (!entry.before || !entry.after) return null;
  const keys = Object.keys(entry.after).filter((k) => !IGNORED.has(k) && JSON.stringify(entry.before![k]) !== JSON.stringify(entry.after![k]));
  if (keys.length === 0) return null;
  return (
    <ul className="diff">
      {keys.map((k) => (
        <li key={k}>
          <span className="diff-key">{k.replace(/_/g, ' ')}</span>
          <span className="diff-old">{fmt(entry.before![k])}</span>
          <span aria-hidden="true">→</span>
          <span className="diff-new">{fmt(entry.after![k])}</span>
        </li>
      ))}
    </ul>
  );
}

export function History({ entity, entityId }: { entity: string; entityId: number }) {
  const q = useAudit(entity, entityId, 30);
  if (q.isLoading) return <Spinner />;
  const entries = q.data?.entries ?? [];
  if (!entries.length) return <p className="muted small">No recorded changes.</p>;
  return (
    <ol className="history">
      {entries.map((e) => (
        <li key={e.id}>
          <div className="history-head">
            <strong>{actionLabel(e.action)}</strong> by {e.actor_name ?? 'system'} · <time>{formatTimestamp(e.created_at)}</time>
          </div>
          <Diff entry={e} />
        </li>
      ))}
    </ol>
  );
}
