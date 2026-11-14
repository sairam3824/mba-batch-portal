import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ACTIVITY_LABELS, ACTIVITY_TYPES, CLASS_TYPE_LABELS, CLASS_TYPES, type ActivityType, type ClassType } from '@shared/constants';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, useClass, useCourses, useSetup } from '../lib/queries';
import { ACTIVITY_BADGE, toneFor } from '../lib/tones';
import { dayMonth, fullDate, longDate, nowTimeIST, timeRange, todayIST } from '../lib/time';
import type { ClassItem } from '../lib/types';
import { History } from './History';
import { Badge, Button, Checkbox, ConfirmButton, Field, Input, Modal, Select, Spinner, Textarea } from './ui';

// ---- Card --------------------------------------------------------------------

export function ActivityBadge({ type }: { type: ActivityType }) {
  return <Badge className={`badge-activity ${toneFor(type)}`}>{ACTIVITY_BADGE[type]}</Badge>;
}

export function StatusBadges({ c }: { c: Pick<ClassItem, 'status' | 'original_date' | 'original_start_time'> }) {
  if (c.status === 'cancelled') return <Badge className="badge-cancelled">CANCELLED</Badge>;
  if (c.status === 'rescheduled')
    return (
      <Badge className="badge-rescheduled" title={c.original_date ? `Originally ${fullDate(c.original_date)} ${c.original_start_time ?? ''}` : undefined}>
        RESCHEDULED
      </Badge>
    );
  return null;
}

export function ClassCard({ c, onOpen, showDate, compact }: { c: ClassItem; onOpen: (id: number) => void; showDate?: boolean; compact?: boolean }) {
  const today = todayIST();
  const now = nowTimeIST();
  const live = c.status !== 'cancelled' && c.date === today && c.start_time <= now && now < c.end_time;
  return (
    <button
      type="button"
      className={`class-card ${toneFor(c.activity_type)} ${c.status === 'cancelled' ? 'is-cancelled' : ''} ${live ? 'is-live' : ''} ${compact ? 'is-compact' : ''}`}
      onClick={() => onOpen(c.id)}
      aria-label={`${c.course_code} ${c.course_name}, ${fullDate(c.date)} ${timeRange(c.start_time, c.end_time)}${c.activity_type ? `, ${ACTIVITY_LABELS[c.activity_type]}` : ''}${c.status !== 'scheduled' ? `, ${c.status}` : ''}`}
    >
      <div className="class-card-time">
        {showDate && <span className="class-card-date">{fullDate(c.date)}</span>}
        <span>{c.start_time}</span>
        <span className="muted">{c.end_time}</span>
      </div>
      <div className="class-card-main">
        {(c.activity_type || c.status !== 'scheduled' || live) && (
          <div className="class-card-badges">
            {live && <Badge className="badge-live">NOW</Badge>}
            {c.activity_type && <ActivityBadge type={c.activity_type} />}
            <StatusBadges c={c} />
          </div>
        )}
        <div className="class-card-title">
          <span className="code">{c.course_code}</span> {c.course_name}
        </div>
        {c.topic && !compact && <p className="class-card-topic">{c.topic}</p>}
        {!compact && (
          <div className="class-card-meta">
            <span>
              {c.venue}
            </span>
            <span>
              {c.faculty}
            </span>
          </div>
        )}
        {c.activity_type && c.activity_description && !compact && <p className="class-card-activity">{c.activity_description}</p>}
      </div>
    </button>
  );
}

// ---- Modal controller --------------------------------------------------------

export type ClassModalState = { mode: 'view'; id: number } | { mode: 'create'; date?: string } | null;

export function ClassModal({ state, onClose }: { state: ClassModalState; onClose: () => void }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'reschedule' | 'cancel'>('view');
  useEffect(() => setMode('view'), [state]);
  const id = state?.mode === 'view' ? state.id : null;
  const q = useClass(id);
  const c = q.data?.class;

  if (!state) return <Modal open={false} onClose={onClose} title="" children={null} />;

  if (state.mode === 'create') {
    return (
      <Modal open onClose={onClose} title="Add class" wide>
        <ClassForm initialDate={state.date} onDone={onClose} />
      </Modal>
    );
  }

  const title = c ? (
    <>
      <span className="code">{c.course_code}</span> {c.course_name}
    </>
  ) : (
    'Class'
  );

  return (
    <Modal open onClose={onClose} title={title} wide={mode === 'edit'}>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <p className="muted">{q.error instanceof ApiError && q.error.status === 404 ? 'This class has been removed.' : 'Could not load this class.'}</p>
      ) : c ? (
        mode === 'edit' ? (
          <ClassForm existing={c} onDone={() => setMode('view')} />
        ) : mode === 'reschedule' ? (
          <RescheduleForm c={c} onDone={() => setMode('view')} />
        ) : mode === 'cancel' ? (
          <CancelForm c={c} onDone={() => setMode('view')} />
        ) : (
          <ClassDetail c={c} linked={q.data!.important_date} hasSeries={!!q.data!.series} onMode={setMode} onClose={onClose} />
        )
      ) : null}
    </Modal>
  );
}

function ClassDetail({
  c,
  linked,
  hasSeries,
  onMode,
  onClose,
}: {
  c: ClassItem;
  linked: { id: number; title: string; date: string; status: string } | null;
  hasSeries: boolean;
  onMode: (m: 'edit' | 'reschedule' | 'cancel') => void;
  onClose: () => void;
}) {
  const { perms } = useAuth();
  const [showHistory, setShowHistory] = useState(false);
  const restore = useAction(() => api(`/classes/${c.id}/restore`, { method: 'POST' }), { invalidate: ['classes', 'class', 'dates'], success: 'Class restored' });
  const remove = useAction(() => api(`/classes/${c.id}`, { method: 'DELETE' }), { invalidate: ['classes', 'dates'], success: 'Class removed', onSuccess: onClose });
  const removeSeries = useAction(
    () => api<{ removed: number }>(`/classes/series/${c.series_id}?from=${c.date}`, { method: 'DELETE' }),
    { invalidate: ['classes', 'dates'], success: (r) => `Removed ${r.removed} recurring classes`, onSuccess: onClose },
  );

  return (
    <div className="detail">
      <div className="detail-badges">
        {c.activity_type && <ActivityBadge type={c.activity_type} />}
        <StatusBadges c={c} />
        <Badge>{CLASS_TYPE_LABELS[c.class_type]}</Badge>
        {hasSeries && (
          <Badge title="Part of a recurring series">
            Recurring
          </Badge>
        )}
      </div>

      {c.status === 'cancelled' && (
        <div className="banner banner-error">This class has been cancelled{c.status_reason ? `: ${c.status_reason}` : '.'}</div>
      )}
      {c.status === 'rescheduled' && c.original_date && (
        <div className="banner banner-warn">
          Rescheduled from {fullDate(c.original_date)} {c.original_start_time}
          {c.status_reason ? ` · ${c.status_reason}` : ''}
        </div>
      )}

      <dl className="detail-grid">
        <dt>
          Date
        </dt>
        <dd>{longDate(c.date)}</dd>
        <dt>
          Time
        </dt>
        <dd>{timeRange(c.start_time, c.end_time)} IST</dd>
        <dt>
          Venue
        </dt>
        <dd>{c.venue}</dd>
        <dt>
          Faculty
        </dt>
        <dd>{c.faculty}</dd>
        {c.topic && (
          <>
            <dt>
              Topic
            </dt>
            <dd className="prewrap">{c.topic}</dd>
          </>
        )}
      </dl>

      {c.activity_type && (
        <section className={`activity-box ${toneFor(c.activity_type)}`}>
          <h3>{ACTIVITY_LABELS[c.activity_type]}</h3>
          <p className="prewrap">{c.activity_description || 'No further instructions provided.'}</p>
          {linked && (
            <Link className="activity-link" to={`/dates?focus=${linked.id}`} onClick={onClose}>
              Listed in Important Dates
            </Link>
          )}
        </section>
      )}

      {c.notes && (
        <section>
          <h3 className="section-label">Notes</h3>
          <p className="prewrap">{c.notes}</p>
        </section>
      )}

      {perms.manageAcademics && (
        <>
          <div className="action-row">
            <Button onClick={() => onMode("edit")}>
              Edit
            </Button>
            <Button onClick={() => onMode('reschedule')}>
              Reschedule
            </Button>
            {c.status === 'cancelled' ? (
              <Button onClick={() => restore.mutate(undefined)} loading={restore.isPending}>
                Restore
              </Button>
            ) : (
              <Button onClick={() => onMode('cancel')}>Cancel class</Button>
            )}
            <ConfirmButton variant="ghost" onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} confirmLabel="Confirm remove">
              Remove
            </ConfirmButton>
            {c.series_id && (
              <ConfirmButton
                variant="ghost"
                onConfirm={() => removeSeries.mutate(undefined)}
                loading={removeSeries.isPending}
                confirmLabel="Remove this & later?"
              >
                Remove series from here
              </ConfirmButton>
            )}
          </div>
          <button type="button" className="link-btn" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? 'Hide' : 'Show'} change history
          </button>
          {showHistory && <History entity="class" entityId={c.id} />}
        </>
      )}
    </div>
  );
}

// ---- Forms -------------------------------------------------------------------

interface FormState {
  course_code: string;
  course_name: string;
  faculty: string;
  venue: string;
  class_type: ClassType;
  date: string;
  start_time: string;
  end_time: string;
  topic: string;
  notes: string;
  activity_type: ActivityType | '';
  activity_description: string;
}

const WEEKDAYS = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
] as const;

export function ClassForm({ existing, initialDate, onDone }: { existing?: ClassItem; initialDate?: string; onDone: () => void }) {
  const courses = useCourses();
  const setup = useSetup();
  const [f, setF] = useState<FormState>(() => ({
    course_code: existing?.course_code ?? '',
    course_name: existing?.course_name ?? '',
    faculty: existing?.faculty ?? '',
    venue: existing?.venue ?? '',
    class_type: existing?.class_type ?? 'lecture',
    date: existing?.date ?? initialDate ?? todayIST(),
    start_time: existing?.start_time ?? '09:00',
    end_time: existing?.end_time ?? '10:15',
    topic: existing?.topic ?? '',
    notes: existing?.notes ?? '',
    activity_type: existing?.activity_type ?? '',
    activity_description: existing?.activity_description ?? '',
  }));
  const [recurring, setRecurring] = useState(false);
  const [days, setDays] = useState<number[]>([]);
  const [endDate, setEndDate] = useState('');
  const [skip, setSkip] = useState('');
  const [scopeFuture, setScopeFuture] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  // Catalogue entries win over names inferred from past classes.
  const courseMap = useMemo(() => {
    const m = new Map<string, { name: string; faculty: string | null }>();
    for (const c of courses.data ?? []) m.set(c.course_code, { name: c.course_name, faculty: null });
    for (const c of setup.data?.courses ?? []) if (c.active) m.set(c.course_code, { name: c.course_name, faculty: c.default_faculty });
    return m;
  }, [courses.data, setup.data]);
  const rooms = (setup.data?.classrooms ?? []).filter((r) => r.active);
  const slots = setup.data?.sessions ?? [];
  const currentSlot = slots.find((s) => s.start_time === f.start_time && s.end_time === f.end_time);

  const pickCourse = (raw: string) => {
    const code = raw.toUpperCase();
    const hit = courseMap.get(code);
    setF((s) => ({
      ...s,
      course_code: code,
      // Fill from the catalogue only when the admin hasn't typed something else.
      course_name: hit && (!s.course_name || [...courseMap.values()].some((v) => v.name === s.course_name)) ? hit.name : s.course_name,
      faculty: hit?.faculty && !s.faculty ? hit.faculty : s.faculty,
    }));
  };

  const base = () => ({
    ...f,
    topic: f.topic || null,
    notes: f.notes || null,
    activity_type: f.activity_type || null,
    activity_description: f.activity_type ? f.activity_description || null : null,
  });

  const save = useAction(
    async () => {
      if (existing) return api(`/classes/${existing.id}`, { method: 'PUT', body: { ...base(), version: existing.version, scope: scopeFuture ? 'future' : 'single' } });
      if (recurring) {
        const { date, ...rest } = base();
        return api('/classes/series', {
          method: 'POST',
          body: {
            ...rest,
            start_date: date,
            end_date: endDate,
            days_of_week: days,
            skip_dates: skip.split(/[\s,]+/).filter(Boolean),
          },
        });
      }
      return api('/classes', { method: 'POST', body: base() });
    },
    {
      invalidate: ['classes', 'class', 'dates', 'courses'],
      success: (r) => {
        const res = r as { created?: number; series_updated?: number };
        if (res.created) return `Added ${res.created} recurring classes`;
        if (res.series_updated) return `Saved and updated ${res.series_updated} later classes`;
        return existing ? 'Class updated' : 'Class added';
      },
      onSuccess: onDone,
    },
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="form-grid">
        <Field label="Course code" error={errors.course_code}>
          <Input
            required
            list="course-codes"
            value={f.course_code}
            onChange={(e) => pickCourse(e.target.value)}
            placeholder="G505"
            autoComplete="off"
          />
          <datalist id="course-codes">
            {[...courseMap.entries()].map(([code, c]) => (
              <option key={code} value={code}>
                {c.name}
              </option>
            ))}
          </datalist>
        </Field>
        <Field label="Course name" error={errors.course_name} className="span-2">
          <Input required value={f.course_name} onChange={(e) => set('course_name', e.target.value)} placeholder="Statistics & Basic Econometrics" />
        </Field>
        <Field label="Faculty" error={errors.faculty}>
          <Input required value={f.faculty} onChange={(e) => set('faculty', e.target.value)} />
        </Field>
        <Field label="Classroom / venue" error={errors.venue}>
          <Input required list="classrooms" value={f.venue} onChange={(e) => set('venue', e.target.value)} placeholder="LT-1" autoComplete="off" />
          <datalist id="classrooms">
            {rooms.map((r) => (
              <option key={r.id} value={r.room}>
                {[r.building, r.capacity ? `${r.capacity} seats` : null].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
        </Field>
        <Field label="Class type" error={errors.class_type}>
          <Select value={f.class_type} onChange={(e) => set('class_type', e.target.value as ClassType)}>
            {CLASS_TYPES.map((t) => (
              <option key={t} value={t}>
                {CLASS_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={recurring ? 'First date' : 'Date'} error={errors.date || errors.start_date}>
          <Input type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} />
        </Field>
        {slots.length > 0 && (
          <Field label="Session" hint="Fills start and end time">
            <Select
              value={currentSlot ? String(currentSlot.id) : ''}
              onChange={(e) => {
                const s = slots.find((x) => String(x.id) === e.target.value);
                if (s) setF((st) => ({ ...st, start_time: s.start_time, end_time: s.end_time }));
              }}
            >
              <option value="">Custom time</option>
              {slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} · {s.start_time}–{s.end_time}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Start time" error={errors.start_time}>
          <Input type="time" required value={f.start_time} onChange={(e) => set('start_time', e.target.value)} />
        </Field>
        <Field label="End time" error={errors.end_time}>
          <Input type="time" required value={f.end_time} onChange={(e) => set('end_time', e.target.value)} />
        </Field>
      </div>

      {!existing && (
        <fieldset className="subform">
          <Checkbox label="Repeat weekly" hint="Creates one class per selected weekday" checked={recurring} onChange={setRecurring} />
          {recurring && (
            <>
              <div className="weekday-picker" role="group" aria-label="Weekdays">
                {WEEKDAYS.map(([d, label]) => (
                  <button
                    type="button"
                    key={d}
                    className={`chip ${days.includes(d) ? 'active' : ''}`}
                    aria-pressed={days.includes(d)}
                    onClick={() => setDays((s) => (s.includes(d) ? s.filter((x) => x !== d) : [...s, d]))}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {errors.days_of_week && <span className="field-error">{errors.days_of_week}</span>}
              <div className="form-grid">
                <Field label="Last date" error={errors.end_date}>
                  <Input type="date" required value={endDate} min={f.date} onChange={(e) => setEndDate(e.target.value)} />
                </Field>
                <Field label="Skip dates" hint="Optional, comma-separated YYYY-MM-DD" className="span-2" error={errors['skip_dates.0']}>
                  <Input value={skip} onChange={(e) => setSkip(e.target.value)} placeholder="2026-12-25, 2027-01-01" />
                </Field>
              </div>
            </>
          )}
        </fieldset>
      )}

      <fieldset className={`subform activity-fieldset ${toneFor(f.activity_type || null)}`}>
        <legend>Academic activity (optional)</legend>
        <Field label="Activity type" error={errors.activity_type}>
          <Select value={f.activity_type} onChange={(e) => set('activity_type', e.target.value as ActivityType | '')}>
            <option value="">None — regular class</option>
            {ACTIVITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACTIVITY_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        {f.activity_type && (
          <Field label="Description & instructions" error={errors.activity_description} hint="Shown to the whole batch and listed in Important Dates">
            <Textarea value={f.activity_description} onChange={(e) => set('activity_description', e.target.value)} placeholder="Quiz on Hypothesis Testing. Closed book." />
          </Field>
        )}
      </fieldset>

      <Field label="Topic / description (optional)" error={errors.topic} hint="What the session covers, if known. Leave empty otherwise.">
        <Textarea rows={2} value={f.topic} onChange={(e) => set('topic', e.target.value)} placeholder="e.g. Hypothesis testing: one- and two-sample t-tests" />
      </Field>

      <Field label="Additional notes (optional)" error={errors.notes}>
        <Textarea value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>

      {existing?.series_id && (
        <Checkbox
          label="Apply course, faculty, venue, time and type to later classes in this series"
          hint="Dates and activities of other classes are not changed"
          checked={scopeFuture}
          onChange={setScopeFuture}
        />
      )}

      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {existing ? 'Save changes' : recurring ? 'Add recurring classes' : 'Add class'}
        </Button>
      </div>
    </form>
  );
}

function RescheduleForm({ c, onDone }: { c: ClassItem; onDone: () => void }) {
  const [f, setF] = useState({ date: c.date, start_time: c.start_time, end_time: c.end_time, venue: c.venue, reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(() => api(`/classes/${c.id}/reschedule`, { method: 'POST', body: { ...f, reason: f.reason || null } }), {
    invalidate: ['classes', 'class', 'dates'],
    success: 'Class rescheduled',
    onSuccess: onDone,
  });
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
      }}
    >
      <p className="muted">
        Currently {fullDate(c.date)}, {timeRange(c.start_time, c.end_time)} in {c.venue}.
        {c.activity_type ? ' The linked Important Dates entry will move too.' : ''}
      </p>
      <div className="form-grid">
        <Field label="New date" error={errors.date}>
          <Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Start" error={errors.start_time}>
          <Input type="time" value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} />
        </Field>
        <Field label="End" error={errors.end_time}>
          <Input type="time" value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value })} />
        </Field>
        <Field label="Venue" error={errors.venue}>
          <Input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} />
        </Field>
        <Field label="Reason (shown to students)" className="span-2">
          <Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Faculty travelling" />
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

function CancelForm({ c, onDone }: { c: ClassItem; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const save = useAction(() => api(`/classes/${c.id}/cancel`, { method: 'POST', body: { reason: reason || null } }), {
    invalidate: ['classes', 'class', 'dates'],
    success: 'Class cancelled',
    onSuccess: onDone,
  });
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined);
      }}
    >
      <p>
        Cancel <strong>{c.course_code}</strong> on {dayMonth(c.date)} at {c.start_time}? It stays on the timetable marked as cancelled
        {c.activity_type ? ', and its Important Dates entry is marked cancelled' : ''}. Use “Remove” instead to delete it entirely.
      </p>
      <Field label="Reason (shown to students)">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Faculty unwell" autoFocus />
      </Field>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" variant="danger" loading={save.isPending}>
          Cancel class
        </Button>
      </div>
    </form>
  );
}
