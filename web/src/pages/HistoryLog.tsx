import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { actionLabel, Diff } from '../components/History';
import { Badge, Button, Empty, ErrorBanner, Segmented, Select, Spinner } from '../components/ui';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAudit } from '../lib/queries';
import { formatTimestamp } from '../lib/time';
import type { ChangeEntry } from '../lib/types';
import { browserLabel } from './Account';

const ENTITY_LABELS: Record<string, string> = {
  class: 'Class',
  class_series: 'Recurring series',
  important_date: 'Important date',
  placement_event: 'Placement event',
  announcement: 'Announcement',
  course: 'Course',
  classroom: 'Classroom',
  session_slot: 'Session',
  user: 'Account',
  auth: 'Sign-in',
};

const TABLE_LABELS: Record<string, string> = {
  users: 'Accounts',
  classes: 'Classes',
  class_series: 'Recurring series',
  important_dates: 'Important dates',
  placement_events: 'Placement events',
  announcements: 'Announcements',
  courses: 'Courses',
  classrooms: 'Classrooms',
  session_slots: 'Sessions',
};

type View = 'activity' | 'changes';

export function HistoryPage() {
  const { user } = useAuth();
  const [view, setView] = useState<View>('activity');
  return (
    <div className="page narrow-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Change history</h1>
        </div>
      </header>
      <div className="toolbar">
        <Segmented<View>
          label="Log"
          value={view}
          onChange={setView}
          options={[
            { value: 'activity', label: 'Admin activity' },
            { value: 'changes', label: 'Database changes' },
          ]}
        />
      </div>
      <p className="muted small">
        {view === 'activity'
          ? 'Every change made through the portal, plus sign-ins. Stored in Supabase and cannot be edited or deleted.'
          : 'Every row inserted, updated or deleted in the database, recorded by database triggers — including edits made directly in Supabase. Cannot be edited or deleted.'}
      </p>
      {view === 'activity' ? <ActivityLog superAdmin={user?.role === 'super_admin'} role={user?.role} /> : <ChangeLog role={user?.role} />}
    </div>
  );
}

function ActivityLog({ superAdmin, role }: { superAdmin: boolean; role?: string }) {
  const [entity, setEntity] = useState('');
  const [limit, setLimit] = useState(50);
  const q = useAudit(entity, undefined, limit);
  const options = superAdmin
    ? Object.keys(ENTITY_LABELS)
    : role === 'academic_admin'
      ? ['class', 'class_series', 'important_date', 'announcement', 'course', 'classroom', 'session_slot']
      : ['placement_event', 'announcement'];
  return (
    <>
      <div className="toolbar">
        <Select className="input input-sm" value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Record type">
          <option value="">All records</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {ENTITY_LABELS[o]}
            </option>
          ))}
        </Select>
      </div>
      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.entries.length ? (
        <Empty title="No changes recorded yet" />
      ) : (
        <>
          <ol className="history history-page">
            {q.data.entries.map((e) => (
              <li key={e.id} className="card">
                <div className="history-head">
                  <span className="row-badges">
                    <Badge>{ENTITY_LABELS[e.entity_type] ?? e.entity_type}</Badge>
                    <Badge className={e.action.startsWith('auto') ? 'badge-info' : e.action.startsWith('login_') ? 'badge-cancelled' : ''}>{actionLabel(e.action)}</Badge>
                  </span>
                  <span className="muted small">
                    {e.actor_name ?? e.actor_email ?? 'system'} · {formatTimestamp(e.created_at)}
                  </span>
                </div>
                <p className={e.action === 'login_failed' || e.action === 'login_blocked' ? 'is-bad' : ''}>{e.summary}</p>
                {(e.ip || e.user_agent) && (
                  <p className="muted small">
                    {browserLabel(e.user_agent)} · IP {e.ip ?? '—'}
                  </p>
                )}
                <Diff entry={e} />
              </li>
            ))}
          </ol>
          {q.data.has_more && (
            <div className="center-pad">
              <Button onClick={() => setLimit((l) => Math.min(l + 50, 200))} loading={q.isFetching} disabled={limit >= 200}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

const fmt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function ChangeLog({ role }: { role?: string }) {
  const [table, setTable] = useState('');
  const [limit, setLimit] = useState(50);
  const q = useQuery({
    queryKey: ['audit', 'changes', table, limit],
    queryFn: () => api<{ entries: ChangeEntry[]; has_more: boolean }>(`/audit/changes${qs({ table, limit })}`),
  });
  const tables =
    role === 'super_admin'
      ? Object.keys(TABLE_LABELS)
      : role === 'academic_admin'
        ? ['classes', 'class_series', 'important_dates', 'announcements', 'courses', 'classrooms', 'session_slots']
        : ['placement_events', 'announcements'];
  return (
    <>
      <div className="toolbar">
        <Select className="input input-sm" value={table} onChange={(e) => setTable(e.target.value)} aria-label="Table">
          <option value="">All tables</option>
          {tables.map((t) => (
            <option key={t} value={t}>
              {TABLE_LABELS[t]}
            </option>
          ))}
        </Select>
      </div>
      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.entries.length ? (
        <Empty title="No database changes recorded yet" />
      ) : (
        <>
          <ol className="history history-page">
            {q.data.entries.map((e) => {
              const direct = e.actor.startsWith('direct database access');
              const title = String(e.new_data?.title ?? e.new_data?.course_name ?? e.new_data?.email ?? e.old_data?.title ?? e.old_data?.course_name ?? e.old_data?.email ?? `#${e.row_id}`);
              return (
                <li key={e.id} className="card">
                  <div className="history-head">
                    <span className="row-badges">
                      <Badge>{TABLE_LABELS[e.table_name] ?? e.table_name}</Badge>
                      <Badge className={e.operation === 'DELETE' ? 'badge-cancelled' : e.operation === 'INSERT' ? 'badge-ok' : ''}>
                        {e.operation === 'INSERT' ? 'Added' : e.operation === 'UPDATE' ? 'Changed' : 'Deleted'}
                      </Badge>
                      {direct && <Badge className="badge-rescheduled">OUTSIDE PORTAL</Badge>}
                    </span>
                    <span className="muted small">{formatTimestamp(e.changed_at)}</span>
                  </div>
                  <p>
                    <strong>{title}</strong> <span className="muted small">by {e.actor}</span>
                  </p>
                  {e.operation === 'UPDATE' && e.changed_fields && (
                    <ul className="diff">
                      {e.changed_fields.map((k) => (
                        <li key={k}>
                          <span className="diff-key">{k.replace(/_/g, ' ')}</span>
                          {k === 'password_hash' ? (
                            <span className="diff-new">password changed</span>
                          ) : (
                            <>
                              <span className="diff-old">{fmt(e.old_data?.[k])}</span>
                              <span aria-hidden="true">→</span>
                              <span className="diff-new">{fmt(e.new_data?.[k])}</span>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
          {q.data.has_more && (
            <div className="center-pad">
              <Button onClick={() => setLimit((l) => Math.min(l + 50, 200))} loading={q.isFetching} disabled={limit >= 200}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
