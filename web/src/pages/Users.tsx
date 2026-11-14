import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ROLE_LABELS, ROLES, type Role } from '@shared/constants';
import { Badge, Button, ConfirmButton, Empty, ErrorBanner, Field, Input, Modal, Select, Spinner } from '../components/ui';
import { api, ApiError, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction } from '../lib/queries';
import { formatTimestamp } from '../lib/time';
import type { AdminUser } from '../lib/types';

const ROLE_HINT: Record<Role, string> = {
  super_admin: 'Full access, including accounts and the sign-in log.',
  academic_admin: 'Manages the timetable, class activities, important dates and academic announcements.',
  placement_admin: 'Manages placement events and placement announcements; sees committee-only content.',
  committee_member: 'Read-only access to committee-only placement events, confidential notes and notices.',
};

export function UsersPage() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<'' | Role>('');
  const [dialog, setDialog] = useState<'add' | { reset: AdminUser } | null>(null);
  const q = useQuery({
    queryKey: ['users', search, role],
    queryFn: () => api<{ users: AdminUser[]; active_count: number; max_accounts: number }>(`/users${qs({ q: search.trim(), role })}`),
  });
  const users = q.data?.users;
  const full = !!q.data && q.data.active_count >= q.data.max_accounts;
  const update = useAction(
    (u: AdminUser & { patch: Partial<{ role: Role; active: boolean }> }) =>
      api(`/users/${u.id}`, { method: 'PUT', body: { name: u.name, username: u.username, role: u.role, active: u.active, ...u.patch } }),
    { invalidate: ['users'], success: 'Account updated' },
  );
  const remove = useAction((id: number) => api(`/users/${id}`, { method: 'DELETE' }), { invalidate: ['users'], success: 'Account deleted' });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Admin accounts</h1>
        </div>
        <Button variant="primary" onClick={() => setDialog('add')} disabled={full} title={full ? 'Account limit reached' : undefined}>
          Add account
        </Button>
      </header>
      <div className="toolbar">
        <Input type="search" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
        <Select className="input input-sm" value={role} onChange={(e) => setRole(e.target.value as Role | '')} aria-label="Role">
          <option value="">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
        {q.data && (
          <span className={`small ${full ? 'is-bad' : 'muted'}`}>
            {q.data.active_count} of {q.data.max_accounts} active accounts used{full ? ' — deactivate or delete one to add another' : ''}
          </span>
        )}
      </div>
      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : !users?.length ? (
        <Empty title="No accounts found" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Last sign-in</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'is-inactive'}>
                  <td>
                    <strong>{u.name}</strong>
                    <div className="muted small">
                      {u.username ? `@${u.username} · ` : ''}
                      {u.email}
                    </div>
                    {u.must_change_password ? <Badge>Password change pending</Badge> : null}
                  </td>
                  <td>
                    <Select
                      className="input input-sm"
                      value={u.role}
                      aria-label={`Role for ${u.name}`}
                      onChange={(e) => update.mutate({ ...u, patch: { role: e.target.value as Role } })}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="small">{u.last_login_at ? formatTimestamp(u.last_login_at) : <span className="muted">Never</span>}</td>
                  <td>{u.active ? <Badge className="badge-ok">Active</Badge> : <Badge className="badge-cancelled">Deactivated</Badge>}</td>
                  <td className="row-actions">
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ reset: u })}>
                      Reset password
                    </Button>
                    {u.id !== me?.id && (
                      <Button size="sm" variant="ghost" onClick={() => update.mutate({ ...u, patch: { active: !u.active } })}>
                        {u.active ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    )}
                    {u.id !== me?.id && (
                      <ConfirmButton size="sm" variant="ghost" onConfirm={() => remove.mutate(u.id)} confirmLabel="Delete account?">
                        Delete
                      </ConfirmButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={dialog === 'add'} onClose={() => setDialog(null)} title="Add user">
        {dialog === 'add' && <AddUser onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={typeof dialog === 'object' && dialog !== null} onClose={() => setDialog(null)} title="Reset password">
        {typeof dialog === 'object' && dialog !== null && <ResetPassword user={dialog.reset} onDone={() => setDialog(null)} />}
      </Modal>
    </div>
  );
}

function AddUser({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: '', email: '', username: '', role: 'academic_admin' as Role, password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(() => api('/users', { method: 'POST', body: f }), { invalidate: ['users'], success: 'User added', onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Full name" error={errors.name}>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Email" error={errors.email}>
        <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      </Field>
      <Field label="Username (optional)" error={errors.username} hint="Can be used instead of the email to sign in">
        <Input autoCapitalize="none" spellCheck={false} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} placeholder="priya.r" />
      </Field>
      <Field label="Role">
        <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
      </Field>
      <p className="muted small">{ROLE_HINT[f.role]}</p>
      <Field label="Temporary password" error={errors.password} hint="The user must change it on first sign-in">
        <Input type="text" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </Field>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Add user
        </Button>
      </div>
    </form>
  );
}

function ResetPassword({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(() => api(`/users/${user.id}/reset-password`, { method: 'POST', body: { password } }), {
    invalidate: ['users'],
    success: 'Password reset; the user has been signed out',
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
      <p>
        Set a temporary password for <strong>{user.name}</strong>. Their existing sessions are signed out and they must choose a new password.
      </p>
      <Field label="Temporary password" error={errors.password}>
        <Input value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
      </Field>
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Reset password
        </Button>
      </div>
    </form>
  );
}
