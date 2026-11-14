import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ACTIVITY_LABELS, ACTIVITY_TYPES } from '@shared/constants';
import { ClassCard, ClassModal, type ClassModalState } from '../components/classes';
import { Button, Empty, ErrorBanner, Select, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useClasses, useCourses } from '../lib/queries';
import { ACTIVITY_BADGE, toneFor } from '../lib/tones';
import { addDays, dayMonth, dayNum, fullDate, startOfWeek, todayIST, weekdayShort } from '../lib/time';
import { useMedia } from '../lib/useMedia';
import type { ClassItem } from '../lib/types';

export function TimetablePage() {
  const { perms } = useAuth();
  const today = todayIST();
  const [params, setParams] = useSearchParams();
  const week = startOfWeek(params.get('week') ?? today);
  const course = params.get('course') ?? '';
  const [selected, setSelected] = useState(() => (startOfWeek(today) === week ? today : week));
  const [modal, setModal] = useState<ClassModalState>(null);
  const wide = useMedia('(min-width: 960px)');

  const q = useClasses(week, addDays(week, 6), course || undefined);
  const courses = useCourses();

  const byDay = useMemo(() => {
    const m = new Map<string, ClassItem[]>();
    for (const c of q.data ?? []) m.set(c.date, [...(m.get(c.date) ?? []), c]);
    return m;
  }, [q.data]);

  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d, i) => i < 6 || byDay.has(d));

  const goWeek = (w: string) => {
    const next = new URLSearchParams(params);
    next.set('week', w);
    setParams(next, { replace: true });
    setSelected(startOfWeek(today) === w ? today : w);
  };
  const setCourse = (c: string) => {
    const next = new URLSearchParams(params);
    if (c) next.set('course', c);
    else next.delete('course');
    setParams(next, { replace: true });
  };

  const activityCount = (q.data ?? []).filter((c) => c.activity_type && c.status !== 'cancelled').length;
  const visibleDays = wide ? days : [selected];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Class Timetable</p>
          <h1>
            {dayMonth(week)} – {dayMonth(addDays(week, 6))}
          </h1>
        </div>
        {perms.manageAcademics && (
          <Button variant="primary" onClick={() => setModal({ mode: 'create', date: selected })}>
            Add class
          </Button>
        )}
      </header>

      <div className="toolbar">
        <div className="btn-group">
          <Button size="sm" aria-label="Previous week" onClick={() => goWeek(addDays(week, -7))}>
            Previous
          </Button>
          <Button size="sm" onClick={() => goWeek(startOfWeek(today))} disabled={week === startOfWeek(today)}>
            This week
          </Button>
          <Button size="sm" aria-label="Next week" onClick={() => goWeek(addDays(week, 7))}>
            Next
          </Button>
        </div>
        <Select value={course} onChange={(e) => setCourse(e.target.value)} aria-label="Filter by course" className="input input-sm">
          <option value="">All courses</option>
          {(courses.data ?? []).map((c) => (
            <option key={c.course_code} value={c.course_code}>
              {c.course_code} · {c.course_name}
            </option>
          ))}
        </Select>
        {activityCount > 0 && (
          <span className="muted small">
            {activityCount} {activityCount === 1 ? 'activity' : 'activities'} this week
          </span>
        )}
      </div>

      {!wide && (
        <div className="daystrip" role="tablist" aria-label="Day">
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const acts = list.filter((c) => c.activity_type && c.status !== 'cancelled');
            return (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={d === selected}
                className={`daystrip-day ${d === selected ? 'active' : ''} ${d === today ? 'is-today' : ''}`}
                onClick={() => setSelected(d)}
              >
                <span className="dow">{weekdayShort(d)}</span>
                <span className="num">{dayNum(d)}</span>
                <span className="dots">
                  {acts.slice(0, 3).map((c) => (
                    <i key={c.id} className={toneFor(c.activity_type)} />
                  ))}
                  {acts.length === 0 && list.length > 0 && <i className="tone-none" />}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : (
        <div className={wide ? 'week-grid' : ''} style={wide ? { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` } : undefined}>
          {visibleDays.map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <section key={d} className={`week-col ${d === today ? 'is-today' : ''}`} aria-label={fullDate(d)}>
                {wide && (
                  <h2 className="week-col-head">
                    <span>{weekdayShort(d)}</span> <strong>{dayNum(d)}</strong>
                  </h2>
                )}
                {list.length === 0 ? (
                  wide ? (
                    <p className="muted small center">No classes</p>
                  ) : (
                    <Empty title="No classes on this day" />
                  )
                ) : (
                  <div className="stack">
                    {list.map((c) => (
                      <ClassCard key={c.id} c={c} onOpen={(id) => setModal({ mode: 'view', id })} compact={wide} />
                    ))}
                  </div>
                )}
                {perms.manageAcademics && wide && (
                  <button type="button" className="add-slot" onClick={() => setModal({ mode: 'create', date: d })} aria-label={`Add class on ${fullDate(d)}`}>
                    
                  </button>
                )}
              </section>
            );
          })}
        </div>
      )}

      <details className="legend">
        <summary>Activity colour key</summary>
        <div className="legend-items">
          {ACTIVITY_TYPES.map((t) => (
            <span key={t} className={`badge badge-activity ${toneFor(t)}`} title={ACTIVITY_LABELS[t]}>
              {ACTIVITY_BADGE[t]}
            </span>
          ))}
        </div>
      </details>

      <ClassModal state={modal} onClose={() => setModal(null)} />
    </div>
  );
}
