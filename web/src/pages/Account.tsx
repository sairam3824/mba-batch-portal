import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button, Field, Input, useToast } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatTimestamp } from '../lib/time';
import type { User } from '../lib/types';

const AUTH_LABEL: Record<string, string> = {
  login: 'Signed in',
  logout: 'Signed out',
  login_failed: 'Failed sign-in',
  login_blocked: 'Blocked (too many attempts)',
  password_change: 'Password changed',
};

export function browserLabel(ua: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function SignInActivity() {
  const q = useQuery({
    queryKey: ['audit', 'mine'],
    queryFn: () =>
      api<{ entries: { id: number; action: string; ip: string | null; user_agent: string | null; created_at: string }[] }>('/auth/activity').then(
        (r) => r.entries,
      ),
  });
  return (
    <section className="card">
      <h2>Recent sign-in activity</h2>
      <p className="muted small" style={{ margin: '4px 0 12px' }}>
        If you don't recognise an entry, change your password and tell a super admin.
      </p>
      {!q.data?.length ? (
        <p className="muted small">No activity recorded.</p>
      ) : (
        <ul className="activity-log">
          {q.data.map((e) => (
            <li key={e.id}>
              <span className={e.action.startsWith('login_') ? 'is-bad' : ''}>{AUTH_LABEL[e.action] ?? e.action}</span>
              <span className="muted">
                {formatTimestamp(e.created_at)} · {browserLabel(e.user_agent)} · {e.ip ?? '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AccountPage({ forced }: { forced?: boolean }) {
  const { setUser, logout, user } = useAuth();
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError('');
    if (next !== confirm) return setErrors({ confirm: 'Passwords do not match' });
    setBusy(true);
    try {
      const res = await api<{ user: User }>('/auth/change-password', { method: 'POST', body: { current_password: cur, new_password: next } });
      setUser(res.user);
      toast('Password changed');
      setCur('');
      setNext('');
      setConfirm('');
    } catch (err) {
      if (err instanceof ApiError && err.details?.length) setErrors({ new_password: err.fieldErrors.new_password });
      else setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const form = (
    <form className={forced ? 'auth-card' : 'card form'} onSubmit={submit}>
      {forced ? <h1>Set a new password</h1> : <h2>Change password</h2>}
      {forced && <p className="muted">Welcome, {user?.name}. Choose your own password to continue.</p>}
      {error && <div className="banner banner-error">{error}</div>}
      <Field label="Current password">
        <Input type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />
      </Field>
      <Field label="New password" error={errors.new_password} hint="At least 10 characters, with letters and numbers">
        <Input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <Field label="Confirm new password" error={errors.confirm}>
        <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      <Button type="submit" variant="primary" loading={busy}>
        Update password
      </Button>
      {forced && (
        <Button variant="ghost" onClick={() => void logout()}>
          Sign out
        </Button>
      )}
    </form>
  );
  if (forced) return <div className="auth-page">{form}</div>;
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Account</p>
          <h1>{user?.name}</h1>
        </div>
      </header>
      <div className="account-grid">
        {form}
        <SignInActivity />
      </div>
    </div>
  );
}
