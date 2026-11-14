import { NavLink, Outlet } from 'react-router-dom';
import { ROLE_LABELS } from '@shared/constants';
import { useAuth } from '../lib/auth';
import { realtimeConfigured, useLiveUpdates } from '../lib/live';

const NAV: { to: string; label: string; end?: boolean }[] = [
  { to: '/', label: 'Today', end: true },
  { to: '/timetable', label: 'Timetable' },
  { to: '/dates', label: 'Dates' },
  { to: '/placement', label: 'Placement' },
  { to: '/announcements', label: 'Notices' },
];

export function Layout() {
  const { user, logout, perms } = useAuth();
  const live = useLiveUpdates();

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span>Batch Portal</span>
          </NavLink>
          <nav className="topnav" aria-label="Primary">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}>
                {n.label}
              </NavLink>
            ))}
            {perms.manageAcademics && <NavLink to="/admin/setup">Setup</NavLink>}
            {perms.viewHistory && <NavLink to="/admin/history">History</NavLink>}
            {perms.manageUsers && <NavLink to="/admin/users">Users</NavLink>}
          </nav>
          <div className="topbar-right">
            {realtimeConfigured && (
              <span className={`live-dot ${live ? 'on' : ''}`} title={live ? 'Live updates connected' : 'Reconnecting…'} aria-label={live ? 'Live' : 'Offline'} />
            )}
            {!user ? (
              <NavLink to="/admin" className="admin-link">
                Admin
              </NavLink>
            ) : (
            <details className="usermenu">
              <summary aria-label="Account menu">
                <span className="avatar">{user?.name.slice(0, 1).toUpperCase()}</span>
              </summary>
              <div className="usermenu-pop">
                <div className="usermenu-who">
                  <strong>{user?.name}</strong>
                  <span className="muted small">
                    {user?.username ? `@${user.username} · ` : ''}
                    {user?.email}
                  </span>
                  <span className="muted small">
                    {user && ROLE_LABELS[user.role]}
                  </span>
                </div>
                {perms.manageAcademics && (
                  <NavLink to="/admin/setup" className="usermenu-item mobile-only">
                    Courses, rooms & sessions
                  </NavLink>
                )}
                {perms.viewHistory && (
                  <NavLink to="/admin/history" className="usermenu-item mobile-only">
                    Change history
                  </NavLink>
                )}
                {perms.manageUsers && (
                  <NavLink to="/admin/users" className="usermenu-item mobile-only">
                    Users & permissions
                  </NavLink>
                )}
                <NavLink to="/account" className="usermenu-item">
                  Account & sign-ins
                </NavLink>
                <button type="button" className="usermenu-item" onClick={() => void logout()}>
                  Sign out
                </button>
              </div>
            </details>
            )}
          </div>
        </div>
      </header>

      <main id="main" className="main">
        <Outlet />
      </main>

      <nav className="tabbar" aria-label="Primary">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end}>
            {n.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
