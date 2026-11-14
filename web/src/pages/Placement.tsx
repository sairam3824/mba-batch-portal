import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PLACEMENT_EVENT_LABELS, PLACEMENT_EVENT_TYPES, type PlacementEventType } from '@shared/constants';
import { StatusBadges } from '../components/classes';
import { History } from '../components/History';
import { Badge, Button, Checkbox, Chip, ConfirmButton, Empty, ErrorBanner, Field, Input, Modal, Segmented, Select, Spinner, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, usePlacement } from '../lib/queries';
import { labelForPlacement, placementTone } from '../lib/tones';
import { addDays, fullDate, placementWhen, relativeDay, timeRange, todayIST } from '../lib/time';
import type { PlacementEvent } from '../lib/types';

type Range = 'upcoming' | 'past';

export function PlacementPage() {
  const { perms } = useAuth();
  const today = todayIST();
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState<Range>('upcoming');
  const [types, setTypes] = useState<PlacementEventType[]>([]);
  const [detail, setDetail] = useState<PlacementEvent | null>(null);
  const [editing, setEditing] = useState<PlacementEvent | 'new' | null>(null);
  const [mode, setMode] = useState<'reschedule' | 'cancel' | null>(null);

  const from = range === 'upcoming' ? today : addDays(today, -180);
  const to = range === 'upcoming' ? addDays(today, 365) : addDays(today, -1);
  const q = usePlacement(from, to, types);
  const events = useMemo(() => (range === 'past' ? [...(q.data ?? [])].reverse() : q.data ?? []), [q.data, range]);

  const focus = Number(params.get('focus')) || null;
  useEffect(() => {
    if (!focus) return;
    api<{ event: PlacementEvent }>(`/placement/${focus}`)
      .then((r) => setDetail(r.event))
      .catch(() => undefined)
      .finally(() => {
        const next = new URLSearchParams(params);
        next.delete('focus');
        setParams(next, { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Keep the open detail in sync with live data.
  useEffect(() => {
    if (!detail) return;
    const fresh = q.data?.find((e) => e.id === detail.id);
    if (fresh && fresh.updated_at !== detail.updated_at) setDetail(fresh);
  }, [q.data, detail]);

  // Confirmed events group by day; tentative ones group by their week / month window.
  const groups = useMemo(() => {
    const m = new Map<string, { label: string; tentative: boolean; items: PlacementEvent[] }>();
    for (const e of events) {
      const key = e.date_precision === 'exact' ? e.date : `${e.date_precision}:${e.date}`;
      const label = e.date_precision === 'exact' ? `${relativeDay(e.date, today)} · ${fullDate(e.date)}` : placementWhen(e);
      if (!m.has(key)) m.set(key, { label, tentative: e.date_precision !== 'exact', items: [] });
      m.get(key)!.items.push(e);
    }
    return [...m.entries()];
  }, [events, today]);

  const toggle = (t: PlacementEventType) => setTypes((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]));
  const closeDetail = () => (setDetail(null), setMode(null));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Placement Committee</p>
          <h1>Placement schedule</h1>
        </div>
        {perms.managePlacement && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add event
          </Button>
        )}
      </header>

      {perms.viewCommittee && (
        <div className="banner banner-info">
          You can see committee-only events and confidential notes. Items marked with a lock are hidden from the batch.
        </div>
      )}

      <div className="toolbar">
        <Segmented<Range> label="Range" value={range} onChange={setRange} options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }]} />
      </div>
      <div className="chips" role="group" aria-label="Event type">
        {PLACEMENT_EVENT_TYPES.map((t) => (
          <Chip key={t} active={types.includes(t)} onClick={() => toggle(t)} className={placementTone(t)}>
            <i className="swatch" /> {PLACEMENT_EVENT_LABELS[t]}
          </Chip>
        ))}
      </div>

      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : groups.length === 0 ? (
        <Empty title={range === 'upcoming' ? 'No upcoming placement events' : 'No past events'} />
      ) : (
        groups.map(([key, g]) => (
          <div key={key} className="day-group">
            <h2 className="day-label">
              {g.label}
              {g.tentative && (
                <>
                  {' '}
                  <Badge className="badge-rescheduled">TENTATIVE</Badge>
                </>
              )}
            </h2>
            <ul className="date-list">
              {g.items.map((e) => (
                <li key={e.id} className={`date-row ${placementTone(e.event_type)} ${e.status === 'cancelled' ? 'is-cancelled' : ''}`}>
                  <button type="button" onClick={() => setDetail(e)}>
                    <span className="date-chip time-chip">
                      <strong>{e.date_precision === 'exact' ? (e.start_time ?? '—') : 'TBC'}</strong>
                      <span>{e.date_precision === 'exact' ? (e.end_time ?? '') : e.date_precision}</span>
                    </span>
                    <span className="date-body">
                      <span className="row-badges">
                        <Badge className={`badge-activity ${placementTone(e.event_type)}`}>{labelForPlacement(e.event_type).toUpperCase()}</Badge>
                        <StatusBadges c={e} />
                        {e.visibility === 'committee' && (
                          <Badge className="badge-committee">
                            COMMITTEE ONLY
                          </Badge>
                        )}
                      </span>
                      <span className="date-title">{e.title}</span>
                      <span className="muted small">
                        {[e.company, e.venue].filter(Boolean).join(' · ') || labelForPlacement(e.event_type)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      <Modal open={!!detail} onClose={closeDetail} title={detail?.title ?? ''} wide={mode !== null}>
        {detail &&
          (mode === 'reschedule' ? (
            <RescheduleForm e={detail} onDone={() => setMode(null)} />
          ) : mode === 'cancel' ? (
            <CancelForm e={detail} onDone={() => setMode(null)} />
          ) : (
            <EventDetail e={detail} onEdit={() => (setEditing(detail), setDetail(null))} onMode={setMode} onClose={closeDetail} />
          ))}
      </Modal>
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add placement event' : 'Edit placement event'} wide>
        {editing !== null && <EventForm existing={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

function EventDetail({ e, onEdit, onMode, onClose }: { e: PlacementEvent; onEdit: () => void; onMode: (m: 'reschedule' | 'cancel') => void; onClose: () => void }) {
  const { perms } = useAuth();
  const [showHistory, setShowHistory] = useState(false);
  const restore = useAction(() => api(`/placement/${e.id}/restore`, { method: 'POST' }), { invalidate: ['placement'], success: 'Event restored' });
  const remove = useAction(() => api(`/placement/${e.id}`, { method: 'DELETE' }), { invalidate: ['placement'], success: 'Event removed', onSuccess: onClose });
  return (
    <div className="detail">
      <div className="detail-badges">
        <Badge className={`badge-activity ${placementTone(e.event_type)}`}>{labelForPlacement(e.event_type).toUpperCase()}</Badge>
        <StatusBadges c={e} />
        {e.visibility === 'committee' ? (
          <Badge className="badge-committee">
            COMMITTEE ONLY
          </Badge>
        ) : (
          perms.viewCommittee && <Badge>Published to batch</Badge>
        )}
      </div>
      {e.status === 'cancelled' && <div className="banner banner-error">This event has been cancelled{e.status_reason ? `: ${e.status_reason}` : '.'}</div>}
      {e.status === 'rescheduled' && e.original_date && (
        <div className="banner banner-warn">
          Rescheduled from {fullDate(e.original_date)} {e.original_start_time ?? ''}
          {e.status_reason ? ` · ${e.status_reason}` : ''}
        </div>
      )}
      <dl className="detail-grid">
        <dt>
          Date
        </dt>
        <dd>{placementWhen(e)}</dd>
        <dt>
          Time
        </dt>
        <dd>{e.start_time ? `${timeRange(e.start_time, e.end_time)} IST` : 'All day'}</dd>
        {e.venue && (
          <>
            <dt>
              Venue
            </dt>
            <dd>{e.venue}</dd>
          </>
        )}
        {e.company && (
          <>
            <dt>
              Company
            </dt>
            <dd>{e.company}</dd>
          </>
        )}
      </dl>
      {e.description && <p className="prewrap">{e.description}</p>}
      {e.confidential_notes && (
        <section className="confidential">
          <h3>
            Confidential — committee only
          </h3>
          <p className="prewrap">{e.confidential_notes}</p>
        </section>
      )}
      {perms.managePlacement && (
        <>
          <div className="action-row">
            <Button onClick={onEdit}>Edit</Button>
            {e.date_precision === 'exact' ? (
              <Button onClick={() => onMode('reschedule')}>Reschedule</Button>
            ) : (
              <Button variant="primary" onClick={onEdit}>
                Confirm date
              </Button>
            )}
            {e.status === 'cancelled' ? (
              <Button onClick={() => restore.mutate(undefined)} loading={restore.isPending}>
                Restore
              </Button>
            ) : (
              <Button onClick={() => onMode('cancel')}>Cancel event</Button>
            )}
            <ConfirmButton variant="ghost" onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} confirmLabel="Confirm remove">
              Remove
            </ConfirmButton>
          </div>
          <button type="button" className="link-btn" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? 'Hide' : 'Show'} change history
          </button>
          {showHistory && <History entity="placement_event" entityId={e.id} />}
        </>
      )}
    </div>
  );
}

function EventForm({ existing, onDone }: { existing?: PlacementEvent; onDone: () => void }) {
  const [f, setF] = useState({
    title: existing?.title ?? '',
    event_type: (existing?.event_type ?? 'company_session') as PlacementEventType,
    company: existing?.company ?? '',
    date_precision: existing?.date_precision ?? 'exact',
    date: existing?.date ?? todayIST(),
    start_time: existing?.start_time ?? '',
    end_time: existing?.end_time ?? '',
    venue: existing?.venue ?? '',
    description: existing?.description ?? '',
    confidential_notes: existing?.confidential_notes ?? '',
  });
  const [publish, setPublish] = useState(existing ? existing.visibility === 'batch' : false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const save = useAction(
    () => {
      const body = { ...f, start_time: f.start_time || null, end_time: f.end_time || null, visibility: publish ? 'batch' : 'committee' };
      return existing ? api(`/placement/${existing.id}`, { method: 'PUT', body }) : api('/placement', { method: 'POST', body });
    },
    { invalidate: ['placement'], success: existing ? 'Event updated' : 'Event added', onSuccess: onDone },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="form-grid">
        <Field label="Title" error={errors.title} className="span-2">
          <Input required value={f.title} onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="Type" error={errors.event_type}>
          <Select value={f.event_type} onChange={(e) => set('event_type', e.target.value)}>
            {PLACEMENT_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {PLACEMENT_EVENT_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Company" hint="Optional" error={errors.company}>
          <Input value={f.company} onChange={(e) => set('company', e.target.value)} />
        </Field>
        <Field label="Date known?" hint={f.date_precision === 'exact' ? 'Exact day confirmed' : 'Shown as tentative until you confirm it'}>
          <Select value={f.date_precision} onChange={(e) => set('date_precision', e.target.value)}>
            <option value="exact">Exact date</option>
            <option value="week">Only the week</option>
            <option value="month">Only the month</option>
          </Select>
        </Field>
        {f.date_precision === 'month' ? (
          <Field label="Month" error={errors.date}>
            <Input type="month" required value={f.date.slice(0, 7)} onChange={(e) => e.target.value && set('date', `${e.target.value}-01`)} />
          </Field>
        ) : (
          <Field
            label={f.date_precision === 'week' ? 'Week starts on' : 'Date'}
            hint={f.date_precision === 'week' ? 'e.g. 1 Dec for "first week of December" (covers 7 days)' : undefined}
            error={errors.date}
          >
            <Input type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
        )}
        <Field label="Start time (if known)" error={errors.start_time}>
          <Input type="time" value={f.start_time} onChange={(e) => set('start_time', e.target.value)} />
        </Field>
        <Field label="End time" error={errors.end_time}>
          <Input type="time" value={f.end_time} onChange={(e) => set('end_time', e.target.value)} />
        </Field>
        <Field label="Venue" error={errors.venue} className="span-2">
          <Input value={f.venue} onChange={(e) => set('venue', e.target.value)} />
        </Field>
      </div>
      <Field label="Description (visible to everyone who can see the event)" error={errors.description}>
        <Textarea value={f.description} onChange={(e) => set('description', e.target.value)} />
      </Field>
      <Field label="Confidential notes (committee only, never shown to students)" error={errors.confidential_notes}>
        <Textarea value={f.confidential_notes} onChange={(e) => set('confidential_notes', e.target.value)} />
      </Field>
      <Checkbox
        label="Publish to the whole batch"
        hint={publish ? 'All students will see this event (confidential notes stay hidden).' : 'Only committee members and admins will see this event.'}
        checked={publish}
        onChange={setPublish}
      />
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {existing ? 'Save changes' : 'Add event'}
        </Button>
      </div>
    </form>
  );
}

function RescheduleForm({ e, onDone }: { e: PlacementEvent; onDone: () => void }) {
  const [f, setF] = useState({ date: e.date, start_time: e.start_time ?? '', end_time: e.end_time ?? '', venue: e.venue ?? '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(
    () =>
      api(`/placement/${e.id}/reschedule`, {
        method: 'POST',
        body: { ...f, start_time: f.start_time || null, end_time: f.end_time || null, venue: f.venue || null, reason: f.reason || null },
      }),
    { invalidate: ['placement'], success: 'Event rescheduled', onSuccess: onDone },
  );
  return (
    <form
      className="form"
      onSubmit={(ev) => {
        ev.preventDefault();
        setErrors({});
        save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
      }}
    >
      <div className="form-grid">
        <Field label="New date" error={errors.date}>
          <Input type="date" value={f.date} onChange={(x) => setF({ ...f, date: x.target.value })} />
        </Field>
        <Field label="Start" error={errors.start_time}>
          <Input type="time" value={f.start_time} onChange={(x) => setF({ ...f, start_time: x.target.value })} />
        </Field>
        <Field label="End" error={errors.end_time}>
          <Input type="time" value={f.end_time} onChange={(x) => setF({ ...f, end_time: x.target.value })} />
        </Field>
        <Field label="Venue">
          <Input value={f.venue} onChange={(x) => setF({ ...f, venue: x.target.value })} />
        </Field>
        <Field label="Reason" className="span-2">
          <Input value={f.reason} onChange={(x) => setF({ ...f, reason: x.target.value })} />
        </Field>
      </div>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Reschedule
        </Button>
      </div>
    </form>
  );
}

function CancelForm({ e, onDone }: { e: PlacementEvent; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const save = useAction(() => api(`/placement/${e.id}/cancel`, { method: 'POST', body: { reason: reason || null } }), {
    invalidate: ['placement'],
    success: 'Event cancelled',
    onSuccess: onDone,
  });
  return (
    <form
      className="form"
      onSubmit={(ev) => {
        ev.preventDefault();
        save.mutate(undefined);
      }}
    >
      <p>The event stays on the schedule marked as cancelled. Use “Remove” to delete it entirely.</p>
      <Field label="Reason">
        <Input value={reason} onChange={(x) => setReason(x.target.value)} autoFocus />
      </Field>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" variant="danger" loading={save.isPending}>
          Cancel event
        </Button>
      </div>
    </form>
  );
}
