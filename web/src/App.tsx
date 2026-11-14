import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Empty, Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import { AccountPage } from './pages/Account';
import { DashboardPage } from './pages/Dashboard';
import { LoginPage } from './pages/Login';

const TimetablePage = lazy(() => import('./pages/Timetable').then((m) => ({ default: m.TimetablePage })));
const DatesPage = lazy(() => import('./pages/ImportantDates').then((m) => ({ default: m.DatesPage })));
const PlacementPage = lazy(() => import('./pages/Placement').then((m) => ({ default: m.PlacementPage })));
const AnnouncementsPage = lazy(() => import('./pages/Announcements').then((m) => ({ default: m.AnnouncementsPage })));
const UsersPage = lazy(() => import('./pages/Users').then((m) => ({ default: m.UsersPage })));
const SetupPage = lazy(() => import('./pages/Setup').then((m) => ({ default: m.SetupPage })));
const HistoryPage = lazy(() => import('./pages/HistoryLog').then((m) => ({ default: m.HistoryPage })));

function Guard({ allow, children }: { allow: boolean; children: ReactNode }) {
  return allow ? <>{children}</> : <Empty title="Not available">You do not have access to this page.</Empty>;
}

/**
 * The batch browses everything without signing in. Admins (and committee
 * members, for committee-only placement content) sign in at /admin.
 */
export function App() {
  const { user, loading, perms } = useAuth();
  if (loading) return <Spinner />;
  if (user?.must_change_password) return <AccountPage forced />;

  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="admin" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="timetable" element={<TimetablePage />} />
          <Route path="dates" element={<DatesPage />} />
          <Route path="placement" element={<PlacementPage />} />
          <Route path="announcements" element={<AnnouncementsPage />} />
          <Route path="account" element={user ? <AccountPage /> : <Navigate to="/admin" replace />} />
          <Route
            path="admin/users"
            element={
              <Guard allow={perms.manageUsers}>
                <UsersPage />
              </Guard>
            }
          />
          <Route
            path="admin/setup"
            element={
              <Guard allow={perms.manageAcademics}>
                <SetupPage />
              </Guard>
            }
          />
          <Route
            path="admin/history"
            element={
              <Guard allow={perms.viewHistory}>
                <HistoryPage />
              </Guard>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
