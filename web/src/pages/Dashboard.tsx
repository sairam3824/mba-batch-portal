import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ANNOUNCEMENT_CATEGORY_LABELS } from '@shared/constants';
import { ActivityBadge, ClassCard, ClassModal, type ClassModalState } from '../components/classes';
import { Badge, Empty, ErrorBanner, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useDashboard } from '../lib/queries';
import { labelForCategory, labelForPlacement, placementTone, toneFor } from '../lib/tones';
import { dayMonth, fullDate, longDate, placementWhen, relativeDay, timeRange, weekdayShort } from '../lib/time';
import type { ClassItem } from '../lib/types';

function Section({ title, link, children, count }: { title: string; link?: { to: string; label: string }; children: ReactNode; count?: number }) {
  return (
    <section className="dash-section">
      <header className="dash-section-head">
        <h2>
          {title}
          {count !== undefined && count > 0 && <span className="count">{count}</span>}
        </h2>
        {link && (
          <Link to={link.to} className="see-all">
            {link.label} 
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

function groupByDate(items: ClassItem[]) {
  const m = new Map<string, ClassItem[]>();
  for (const c of items) m.set(c.date, [...(m.get(c.date) ?? []), c]);
  return [...m.entries()];
}

export function DashboardPage() {
  const { user } = useAuth();
  const q = useDashboard();
  const [modal, setModal] = useState<ClassModalState>(null);
  const open = (id: number) => setModal({ mode: 'view', id });

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBanner error={q.error} />;
  const d = q.data;

  const activeToday = d.today_classes.filter((c) => c.status !== 'cancelled');
  const remainingToday = activeToday.filter((c) => c.end_time > d.now);
  const nextDate = d.important_dates[0];
  const nextPlacement = d.placement[0];

  return (
    <div className="page dashboard">
      <header className="page-head">
        <div>
          <p className="eyebrow">{longDate(d.today)}</p>
          <h1>{user ? `Hello, ${user.name.split(' ')[0]}` : 'Batch dashboard'}</h1>
        </div>
      </header>

      <div className="glance" role="list">
        <div role="listitem" className="glance-item">
          <span className="glance-num">{activeToday.length}</span>
          <span className="glance-label">
            {activeToday.length === 1 ? 'class' : 'classes'} today{activeToday.length ? ` · ${remainingToday.length} left` : ''}
          </span>
        </div>
        <div role="listitem" className="glance-item">
          <span className="glance-num">{d.activities.length}</span>
          <span className="glance-label">activities in 2 weeks</span>
        </div>
        <div role="listitem" className="glance-item">
          <span className="glance-num small">{nextDate ? relativeDay(nextDate.date, d.today) : '—'}</span>
          <span className="glance-label">{nextDate ? nextDate.title : 'no upcoming dates'}</span>
        </div>
        <div role="listitem" className="glance-item">
          <span className="glance-num small">{nextPlacement ? relativeDay(nextPlacement.date, d.today) : '—'}</span>
          <span className="glance-label">{nextPlacement ? nextPlacement.title : 'no placement events'}</span>
        </div>
      </div>

      <div className="dash-grid">
        <div className="dash-col">
          <Section title="Today's classes" link={{ to: '/timetable', label: 'Timetable' }}>
            {d.today_classes.length === 0 ? (
              <Empty title="No classes today" />
            ) : (
              <div className="stack">
                {d.today_classes.map((c) => (
                  <ClassCard key={c.id} c={c} onOpen={open} />
                ))}
              </div>
            )}
          </Section>

          <Section title="Upcoming classes">
            {d.upcoming_classes.length === 0 ? (
              <Empty title="Nothing scheduled in the next 3 days" />
            ) : (
              groupByDate(d.upcoming_classes).map(([date, list]) => (
                <div key={date} className="day-group">
                  <h3 className="day-label">
                    {relativeDay(date, d.today)} <span className="muted">· {fullDate(date)}</span>
                  </h3>
                  <div className="stack">
                    {list.map((c) => (
                      <ClassCard key={c.id} c={c} onOpen={open} compact />
                    ))}
                  </div>
                </div>
              ))
            )}
          </Section>
        </div>

        <div className="dash-col">
          <Section title="Class activities" count={d.activities.length} link={{ to: '/dates?category=quiz,assignment,case_study,presentation', label: 'All' }}>
            {d.activities.length === 0 ? (
              <Empty title="No quizzes, assignments or case studies in the next 2 weeks" />
            ) : (
              <ul className="activity-list">
                {d.activities.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={`activity-row ${toneFor(c.activity_type)} ${c.status === 'cancelled' ? 'is-cancelled' : ''}`} onClick={() => open(c.id)}>
                      <span className="activity-when">
                        <strong>{weekdayShort(c.date)}</strong>
                        <span>{dayMonth(c.date)}</span>
                      </span>
                      <span className="activity-what">
                        <span className="row-badges">
                          <ActivityBadge type={c.activity_type!} />
                          {c.status === 'cancelled' && <Badge className="badge-cancelled">CANCELLED</Badge>}
                        </span>
                        <span className="activity-title">
                          <span className="code">{c.course_code}</span> {c.course_name}
                        </span>
                        <span className="muted small">
                          {relativeDay(c.date, d.today)} · {c.start_time} · {c.venue}
                          {c.activity_description ? ` · ${c.activity_description}` : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Upcoming important dates" link={{ to: '/dates', label: 'Calendar' }}>
            {d.important_dates.length === 0 ? (
              <Empty title="No important dates in the next 30 days" />
            ) : (
              <ul className="date-list">
                {d.important_dates.map((x) => (
                  <li key={x.id} className={`date-row ${toneFor(x.category)}`}>
                    <Link to={`/dates?focus=${x.id}`}>
                      <span className="date-chip">
                        <strong>{dayMonth(x.date).split(' ')[0]}</strong>
                        <span>{dayMonth(x.date).split(' ')[1]}</span>
                      </span>
                      <span className="date-body">
                        <span className="date-title">{x.title}</span>
                        <span className="muted small">
                          {labelForCategory(x.category)} · {relativeDay(x.date, d.today)}
                          {x.start_time ? ` · ${timeRange(x.start_time, x.end_time)}` : ''}
                          {x.course_code ? ` · ${x.course_code}` : ''}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Placement schedule" link={{ to: '/placement', label: 'All' }}>
            {d.placement.length === 0 ? (
              <Empty title="No placement events in the next 3 weeks" />
            ) : (
              <ul className="date-list">
                {d.placement.map((p) => (
                  <li key={p.id} className={`date-row ${placementTone(p.event_type)}`}>
                    <Link to={`/placement?focus=${p.id}`}>
                      <span className="date-chip">
                        {p.date_precision === 'exact' ? (
                          <>
                            <strong>{dayMonth(p.date).split(' ')[0]}</strong>
                            <span>{dayMonth(p.date).split(' ')[1]}</span>
                          </>
                        ) : (
                          <>
                            <strong>TBC</strong>
                            <span>{p.date_precision}</span>
                          </>
                        )}
                      </span>
                      <span className="date-body">
                        <span className="date-title">
                          {p.title} {p.visibility === 'committee' && <Badge className="badge-committee">COMMITTEE ONLY</Badge>}
                        </span>
                        <span className="muted small">
                          {labelForPlacement(p.event_type)} · {p.date_precision === 'exact' ? relativeDay(p.date, d.today) : placementWhen(p)}
                          {p.start_time ? ` · ${timeRange(p.start_time, p.end_time)}` : ''}
                          {p.venue ? ` · ${p.venue}` : ''}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Recent announcements" link={{ to: '/announcements', label: 'All' }}>
            {d.announcements.length === 0 ? (
              <Empty title="No announcements yet" />
            ) : (
              <ul className="ann-mini">
                {d.announcements.map((a) => (
                  <li key={a.id}>
                    <Link to={`/announcements#a${a.id}`}>
                      <span className="row-badges">
                        <Badge className={`cat-${a.category}`}>{ANNOUNCEMENT_CATEGORY_LABELS[a.category]}</Badge>
                        {a.pinned ? <Badge>Pinned</Badge> : null}
                      </span>
                      <span className="date-title">{a.title}</span>
                      <span className="muted small clamp-2">{a.body}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      <ClassModal state={modal} onClose={() => setModal(null)} />
    </div>
  );
}
