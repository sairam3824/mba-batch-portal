import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DATE_CATEGORIES, DATE_CATEGORY_LABELS, type DateCategory } from '@shared/constants';
import { ClassModal, type ClassModalState } from '../components/classes';
import { History } from '../components/History';
import { Badge, Button, Chip, ConfirmButton, Empty, ErrorBanner, Field, Input, Modal, Segmented, Select, Spinner, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, useCourses, useImportantDates } from '../lib/queries';
import { labelForCategory, toneFor } from '../lib/tones';
import {
  addDays,
  addMonths,
  dayMonth,
  dayNum,
  endOfMonth,
  fullDate,
  longDate,
  monthLabel,
  relativeDay,
  startOfMonth,
  startOfWeek,
  timeRange,
  todayIST,
  weekdayShort,
} from '../lib/time';
import type { ImportantDate } from '../lib/types';

type View = 'calendar' | 'timeline' | 'list';
type Preset = 'upcoming' | '30' | 'month' | 'past' | 'custom';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming (6 months)' },
  { value: '30', label: 'Next 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'past', label: 'Past 3 months' },
  { value: 'custom', label: 'Custom range' },
];

function presetRange(p: Preset, today: string, custom: { from: string; to: string }) {
  switch (p) {
    case '30':
      return { from: today, to: addDays(today, 30) };
    case 'month':
      return { from: startOfMonth(today), to: endOfMonth(today) };
    case 'past':
      return { from: addDays(today, -92), to: addDays(today, -1) };
    case 'custom':
      return custom;
    default:
      return { from: today, to: addDays(today, 183) };
  }
}

const isPast = (d: ImportantDate, today: string) => (d.end_date ?? d.date) < today;
const dateSpan = (d: ImportantDate) => (d.end_date && d.end_date !== d.date ? `${fullDate(d.date)} – ${fullDate(d.end_date)}` : fullDate(d.date));

export function DatesPage() {
  const { perms } = useAuth();
  const today = todayIST();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'calendar';
  const categories = (params.get('category') ?? '').split(',').filter((c): c is DateCategory => (DATE_CATEGORIES as readonly string[]).includes(c));
  const course = params.get('course') ?? '';
  const focus = Number(params.get('focus')) || null;

  const [month, setMonth] = useState(startOfMonth(today));
  const [preset, setPreset] = useState<Preset>('upcoming');
  const [custom, setCustom] = useState({ from: today, to: addDays(today, 60) });
  const [search, setSearch] = useState('');
  const [selectedDay, setSelectedDay] = useState<string>(today);
  const [detail, setDetail] = useState<ImportantDate | null>(null);
  const [editing, setEditing] = useState<ImportantDate | 'new' | null>(null);
  const [classModal, setClassModal] = useState<ClassModalState>(null);
  const [showFilters, setShowFilters] = useState(categories.length > 0 || !!course);

  const gridStart = startOfWeek(month);
  const gridEnd = addDays(startOfWeek(endOfMonth(month)), 6);
  const range = view === 'calendar' ? { from: gridStart, to: gridEnd } : presetRange(preset, today, custom);

  const q = useImportantDates({ ...range, category: categories, course, q: search.trim() });
  const courses = useCourses();
  const dates = q.data ?? [];

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };
  const toggleCategory = (c: DateCategory) => {
    const set = new Set(categories);
    set.has(c) ? set.delete(c) : set.add(c);
    update({ category: [...set].join(',') || null });
  };

  // Deep link (?focus=id): load that entry, jump the calendar to it and open it.
  useEffect(() => {
    if (!focus) return;
    let cancelled = false;
    api<{ date: ImportantDate }>(`/important-dates/${focus}`)
      .then((r) => {
        if (cancelled) return;
        setMonth(startOfMonth(r.date.date));
        setSelectedDay(r.date.date);
        setDetail(r.date);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && update({ focus: null }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const byDay = useMemo(() => {
    const m = new Map<string, ImportantDate[]>();
    for (const d of dates) {
      const last = d.end_date && d.end_date > d.date ? d.end_date : d.date;
      for (let day = d.date, i = 0; day <= last && i < 62; day = addDays(day, 1), i++) m.set(day, [...(m.get(day) ?? []), d]);
    }
    return m;
  }, [dates]);

  const openDetail = (d: ImportantDate) => setDetail(d);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Important Dates</p>
          <h1>{view === 'calendar' ? monthLabel(month) : 'Academic calendar'}</h1>
        </div>
        {perms.manageAcademics && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add date
          </Button>
        )}
      </header>

      <div className="toolbar">
        <Segmented<View>
          label="View"
          value={view}
          onChange={(v) => update({ view: v === 'calendar' ? null : v })}
          options={[
            { value: 'calendar', label: 'Calendar' },
            { value: 'timeline', label: 'Timeline' },
            { value: 'list', label: 'List' },
          ]}
        />
        {view === 'calendar' ? (
          <div className="btn-group">
            <Button size="sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
            Previous
          </Button>
            <Button size="sm" onClick={() => (setMonth(startOfMonth(today)), setSelectedDay(today))} disabled={month === startOfMonth(today)}>
              Today
            </Button>
            <Button size="sm" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>
            Next
          </Button>
          </div>
        ) : (
          <Select className="input input-sm" value={preset} onChange={(e) => setPreset(e.target.value as Preset)} aria-label="Date range">
            {PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        )}
        <Button size="sm" variant={showFilters ? 'secondary' : 'ghost'} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          Filters{categories.length + (course ? 1 : 0) ? ` (${categories.length + (course ? 1 : 0)})` : ''}
        </Button>
      </div>

      {view !== 'calendar' && preset === 'custom' && (
        <div className="toolbar">
          <Field label="From">
            <Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
          </Field>
          <Field label="To">
            <Input type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </Field>
        </div>
      )}

      {showFilters && (
        <div className="filters card">
          <div className="filters-row">
            <Input type="search" placeholder="Search title or description" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
            <Select value={course} onChange={(e) => update({ course: e.target.value || null })} aria-label="Course">
              <option value="">All courses</option>
              {(courses.data ?? []).map((c) => (
                <option key={c.course_code} value={c.course_code}>
                  {c.course_code} · {c.course_name}
                </option>
              ))}
            </Select>
          </div>
          <div className="chips" role="group" aria-label="Categories">
            {DATE_CATEGORIES.map((c) => (
              <Chip key={c} active={categories.includes(c)} onClick={() => toggleCategory(c)} className={toneFor(c)}>
                <i className="swatch" /> {DATE_CATEGORY_LABELS[c]}
              </Chip>
            ))}
          </div>
          {(categories.length > 0 || course || search) && (
            <button type="button" className="link-btn" onClick={() => (update({ category: null, course: null }), setSearch(''))}>
              Clear filters
            </button>
          )}
        </div>
      )}

      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : view === 'calendar' ? (
        <>
          <div className="cal" role="grid" aria-label={monthLabel(month)}>
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div key={d} className="cal-dow" role="columnheader">
                {d}
              </div>
            ))}
            {Array.from({ length: Math.round((Date.parse(gridEnd) - Date.parse(gridStart)) / 86_400_000) + 1 }, (_, i) => addDays(gridStart, i)).map((day) => {
              const items = byDay.get(day) ?? [];
              const out = day.slice(0, 7) !== month.slice(0, 7);
              return (
                <button
                  key={day}
                  type="button"
                  role="gridcell"
                  aria-selected={day === selectedDay}
                  aria-label={`${longDate(day)}: ${items.length} events`}
                  className={`cal-cell ${out ? 'is-out' : ''} ${day === today ? 'is-today' : ''} ${day === selectedDay ? 'is-selected' : ''}`}
                  onClick={() => setSelectedDay(day)}
                >
                  <span className="cal-num">{dayNum(day)}</span>
                  <span className="cal-items">
                    {items.slice(0, 3).map((d) => (
                      <span key={d.id} className={`cal-item ${toneFor(d.category)} ${d.status === 'cancelled' ? 'is-cancelled' : ''}`}>
                        <span className="cal-item-text">{d.title}</span>
                      </span>
                    ))}
                    {items.length > 3 && <span className="cal-more">+{items.length - 3}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <section className="cal-day">
            <h2 className="day-label">
              {relativeDay(selectedDay, today)} <span className="muted">· {fullDate(selectedDay)}</span>
            </h2>
            {(byDay.get(selectedDay) ?? []).length === 0 ? (
              <p className="muted small">Nothing scheduled.</p>
            ) : (
              <DateRows items={byDay.get(selectedDay)!} onOpen={openDetail} today={today} />
            )}
          </section>
        </>
      ) : dates.length === 0 ? (
        <Empty title="No important dates match">
          Try a wider date range or clear the filters.
        </Empty>
      ) : view === 'timeline' ? (
        <Timeline items={dates} onOpen={openDetail} today={today} />
      ) : (
        <DateRows items={dates} onOpen={openDetail} today={today} showDate />
      )}

      <DateDetailModal
        date={detail}
        onClose={() => setDetail(null)}
        onEdit={(d) => (setDetail(null), setEditing(d))}
        onOpenClass={(id) => (setDetail(null), setClassModal({ mode: 'view', id }))}
      />
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add important date' : 'Edit important date'} wide>
        {editing !== null && <DateForm existing={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Modal>
      <ClassModal state={classModal} onClose={() => setClassModal(null)} />
    </div>
  );
}

function DateRows({ items, onOpen, today, showDate }: { items: ImportantDate[]; onOpen: (d: ImportantDate) => void; today: string; showDate?: boolean }) {
  return (
    <ul className="date-list">
      {items.map((d) => (
        <li key={d.id} className={`date-row ${toneFor(d.category)} ${d.status === 'cancelled' ? 'is-cancelled' : ''} ${isPast(d, today) ? 'is-past' : ''}`}>
          <button type="button" onClick={() => onOpen(d)}>
            {showDate && (
              <span className="date-chip">
                <strong>{dayNum(d.date)}</strong>
                <span>{dayMonth(d.date).split(' ')[1]}</span>
              </span>
            )}
            <span className="date-body">
              <span className="row-badges">
                <Badge className={`badge-activity ${toneFor(d.category)}`}>{labelForCategory(d.category).toUpperCase()}</Badge>
                {d.status === 'cancelled' && <Badge className="badge-cancelled">CANCELLED</Badge>}
                {d.class_id && (
                  <Badge title="Synced from the class timetable">
                    Class
                  </Badge>
                )}
              </span>
              <span className="date-title">{d.title}</span>
              <span className="muted small">
                {showDate ? `${weekdayShort(d.date)} · ` : ''}
                {d.end_date && d.end_date !== d.date ? `until ${dayMonth(d.end_date)} · ` : ''}
                {timeRange(d.start_time, d.end_time)}
                {d.course_code ? ` · ${d.course_code}${d.course_name ? ` ${d.course_name}` : ''}` : ''}
                {showDate ? ` · ${relativeDay(d.date, today)}` : ''}
              </span>
              {d.description && <span className="small clamp-2">{d.description}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Timeline({ items, onOpen, today }: { items: ImportantDate[]; onOpen: (d: ImportantDate) => void; today: string }) {
  const months = new Map<string, Map<string, ImportantDate[]>>();
  for (const d of items) {
    const m = d.date.slice(0, 7);
    if (!months.has(m)) months.set(m, new Map());
    const days = months.get(m)!;
    days.set(d.date, [...(days.get(d.date) ?? []), d]);
  }
  let todayMarked = false;
  return (
    <div className="timeline">
      {[...months.entries()].map(([m, days]) => (
        <section key={m}>
          <h2 className="timeline-month">{monthLabel(`${m}-01`)}</h2>
          <ol className="timeline-list">
            {[...days.entries()].map(([day, list]) => {
              const markToday = !todayMarked && day >= today;
              if (markToday) todayMarked = true;
              return (
                <li key={day} className={`timeline-day ${day < today ? 'is-past' : ''}`}>
                  {markToday && (
                    <div className="timeline-today" aria-label="Today">
                      Today
                    </div>
                  )}
                  <div className="timeline-date">
                    <strong>{dayNum(day)}</strong>
                    <span>{weekdayShort(day)}</span>
                  </div>
                  <div className="timeline-events">
                    {list.map((d) => (
                      <button key={d.id} type="button" className={`timeline-event ${toneFor(d.category)} ${d.status === 'cancelled' ? 'is-cancelled' : ''}`} onClick={() => onOpen(d)}>
                        <span className="row-badges">
                          <Badge className={`badge-activity ${toneFor(d.category)}`}>{labelForCategory(d.category).toUpperCase()}</Badge>
                          {d.status === 'cancelled' && <Badge className="badge-cancelled">CANCELLED</Badge>}
                        </span>
                        <span className="date-title">{d.title}</span>
                        <span className="muted small">
                          {d.end_date && d.end_date !== d.date ? `until ${dayMonth(d.end_date)} · ` : ''}
                          {timeRange(d.start_time, d.end_time)}
                          {d.course_code ? ` · ${d.course_code}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

function DateDetailModal({
  date,
  onClose,
  onEdit,
  onOpenClass,
}: {
  date: ImportantDate | null;
  onClose: () => void;
  onEdit: (d: ImportantDate) => void;
  onOpenClass: (id: number) => void;
}) {
  const { perms } = useAuth();
  const [showHistory, setShowHistory] = useState(false);
  const remove = useAction(() => api(`/important-dates/${date!.id}`, { method: 'DELETE' }), { invalidate: ['dates'], success: 'Date removed', onSuccess: onClose });
  useEffect(() => setShowHistory(false), [date]);
  if (!date) return <Modal open={false} onClose={onClose} title="" children={null} />;
  return (
    <Modal open onClose={onClose} title={date.title}>
      <div className="detail">
        <div className="detail-badges">
          <Badge className={`badge-activity ${toneFor(date.category)}`}>{labelForCategory(date.category).toUpperCase()}</Badge>
          {date.status === 'cancelled' && <Badge className="badge-cancelled">CANCELLED</Badge>}
        </div>
        {date.status === 'cancelled' && <div className="banner banner-error">This {date.class_id ? 'class activity' : 'event'} has been cancelled.</div>}
        <dl className="detail-grid">
          <dt>
            Date
          </dt>
          <dd>{date.end_date && date.end_date !== date.date ? dateSpan(date) : longDate(date.date)}</dd>
          <dt>
            Time
          </dt>
          <dd>{date.start_time ? `${timeRange(date.start_time, date.end_time)} IST` : 'All day'}</dd>
          {date.course_code && (
            <>
              <dt>
                Course
              </dt>
              <dd>
                {date.course_code} {date.course_name}
              </dd>
            </>
          )}
          {date.class_venue && (
            <>
              <dt>
                Venue
              </dt>
              <dd>{date.class_venue}</dd>
            </>
          )}
        </dl>
        {date.description && <p className="prewrap">{date.description}</p>}
        {date.class_id ? (
          <div className="banner banner-info">
            Synced from the timetable. Changes to the class update this entry automatically.
            <Button size="sm" onClick={() => onOpenClass(date.class_id!)}>
              View class
            </Button>
          </div>
        ) : (
          perms.manageAcademics && (
            <>
              <div className="action-row">
                <Button onClick={() => onEdit(date)}>Edit</Button>
                <ConfirmButton variant="ghost" onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} confirmLabel="Confirm remove">
                  Remove
                </ConfirmButton>
              </div>
              <button type="button" className="link-btn" onClick={() => setShowHistory((v) => !v)}>
                {showHistory ? 'Hide' : 'Show'} change history
              </button>
              {showHistory && <History entity="important_date" entityId={date.id} />}
            </>
          )
        )}
      </div>
    </Modal>
  );
}

// Activity categories are produced by class sync; standalone dates usually use the rest.
const STANDALONE_FIRST: DateCategory[] = ['examination', 'registration', 'simulation_open', 'simulation_close', 'holiday', 'special_lecture', 'other'];

function DateForm({ existing, onDone }: { existing?: ImportantDate; onDone: () => void }) {
  const [f, setF] = useState({
    title: existing?.title ?? '',
    category: (existing?.category ?? 'examination') as DateCategory,
    date: existing?.date ?? todayIST(),
    end_date: existing?.end_date ?? '',
    start_time: existing?.start_time ?? '',
    end_time: existing?.end_time ?? '',
    course_code: existing?.course_code ?? '',
    course_name: existing?.course_name ?? '',
    description: existing?.description ?? '',
    status: existing?.status ?? 'active',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const save = useAction(
    () => {
      const body = { ...f, end_date: f.end_date || null, start_time: f.start_time || null, end_time: f.end_time || null };
      return existing ? api(`/important-dates/${existing.id}`, { method: 'PUT', body }) : api('/important-dates', { method: 'POST', body });
    },
    { invalidate: ['dates', 'courses'], success: existing ? 'Date updated' : 'Date added', onSuccess: onDone },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };
  const ordered = [...STANDALONE_FIRST, ...DATE_CATEGORIES.filter((c) => !STANDALONE_FIRST.includes(c))];
  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="form-grid">
        <Field label="Title" error={errors.title} className="span-2">
          <Input required value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Term I Mid-term Examinations" />
        </Field>
        <Field label="Category" error={errors.category}>
          <Select value={f.category} onChange={(e) => set('category', e.target.value)}>
            {ordered.map((c) => (
              <option key={c} value={c}>
                {DATE_CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" error={errors.date}>
          <Input type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} />
        </Field>
        <Field label="End date" hint="For multi-day events" error={errors.end_date}>
          <Input type="date" value={f.end_date} min={f.date} onChange={(e) => set('end_date', e.target.value)} />
        </Field>
        <Field label="Time" hint="Leave empty for all day" error={errors.start_time}>
          <Input type="time" value={f.start_time} onChange={(e) => set('start_time', e.target.value)} />
        </Field>
        <Field label="End time" error={errors.end_time}>
          <Input type="time" value={f.end_time} onChange={(e) => set('end_time', e.target.value)} />
        </Field>
        <Field label="Course code" hint="Optional" error={errors.course_code}>
          <Input value={f.course_code} onChange={(e) => set('course_code', e.target.value.toUpperCase())} />
        </Field>
        <Field label="Course name" error={errors.course_name}>
          <Input value={f.course_name} onChange={(e) => set('course_name', e.target.value)} />
        </Field>
        <Field label="Status">
          <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="active">Active</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </Field>
      </div>
      <Field label="Description" error={errors.description}>
        <Textarea value={f.description} onChange={(e) => set('description', e.target.value)} />
      </Field>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {existing ? 'Save changes' : 'Add date'}
        </Button>
      </div>
    </form>
  );
}
