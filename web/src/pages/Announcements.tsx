import { useState, type FormEvent } from 'react';
import { ANNOUNCEMENT_CATEGORIES, ANNOUNCEMENT_CATEGORY_LABELS, type AnnouncementCategory } from '@shared/constants';
import { Badge, Button, Checkbox, ConfirmButton, Empty, ErrorBanner, Field, Input, Modal, Segmented, Select, Spinner, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAction, useAnnouncements } from '../lib/queries';
import { formatTimestamp } from '../lib/time';
import type { Announcement } from '../lib/types';

type Filter = '' | AnnouncementCategory;

export function AnnouncementsPage() {
  const { perms } = useAuth();
  const [cat, setCat] = useState<Filter>('');
  const [limit, setLimit] = useState(20);
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const q = useAnnouncements(cat, limit);
  const remove = useAction((id: number) => api(`/announcements/${id}`, { method: 'DELETE' }), { invalidate: ['announcements'], success: 'Announcement removed' });

  return (
    <div className="page narrow-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Announcements</p>
          <h1>Batch notices</h1>
        </div>
        {perms.anyAnnouncement && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            Post
          </Button>
        )}
      </header>
      <div className="toolbar">
        <Segmented<Filter>
          label="Category"
          value={cat}
          onChange={setCat}
          options={[{ value: '', label: 'All' }, ...ANNOUNCEMENT_CATEGORIES.map((c) => ({ value: c, label: ANNOUNCEMENT_CATEGORY_LABELS[c] }))]}
        />
      </div>
      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.announcements.length ? (
        <Empty title="No announcements" />
      ) : (
        <>
          <div className="stack">
            {q.data.announcements.map((a) => (
              <article key={a.id} id={`a${a.id}`} className={`card announcement ${a.pinned ? 'is-pinned' : ''}`}>
                <header>
                  <span className="row-badges">
                    <Badge className={`cat-${a.category}`}>{ANNOUNCEMENT_CATEGORY_LABELS[a.category]}</Badge>
                    {a.pinned ? <Badge>Pinned</Badge> : null}
                    {a.audience === 'committee' && (
                      <Badge className="badge-committee">
                        COMMITTEE ONLY
                      </Badge>
                    )}
                  </span>
                  <h2>{a.title}</h2>
                  <p className="muted small">
                    {a.author_name ?? 'Admin'} · {formatTimestamp(a.created_at)}
                    {a.updated_at !== a.created_at ? ` · edited ${formatTimestamp(a.updated_at)}` : ''}
                  </p>
                </header>
                <p className="prewrap">{a.body}</p>
                {perms.manageAnnouncement(a.category) && (
                  <div className="action-row">
                    <Button size="sm" onClick={() => setEditing(a)}>
                      Edit
                    </Button>
                    <ConfirmButton size="sm" variant="ghost" onConfirm={() => remove.mutate(a.id)} confirmLabel="Confirm remove">
                      Remove
                    </ConfirmButton>
                  </div>
                )}
              </article>
            ))}
          </div>
          {q.data.has_more && (
            <div className="center-pad">
              <Button onClick={() => setLimit((l) => l + 20)} loading={q.isFetching}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Post announcement' : 'Edit announcement'} wide>
        {editing !== null && <AnnouncementForm existing={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

function AnnouncementForm({ existing, onDone }: { existing?: Announcement; onDone: () => void }) {
  const { perms } = useAuth();
  const allowed = ANNOUNCEMENT_CATEGORIES.filter((c) => perms.manageAnnouncement(c));
  const [f, setF] = useState({
    title: existing?.title ?? '',
    body: existing?.body ?? '',
    category: (existing?.category ?? allowed[0]) as AnnouncementCategory,
    committee: existing?.audience === 'committee',
    pinned: !!existing?.pinned,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(
    () => {
      const body = {
        title: f.title,
        body: f.body,
        category: f.category,
        pinned: f.pinned,
        audience: f.category === 'placement' && f.committee ? 'committee' : 'batch',
      };
      return existing ? api(`/announcements/${existing.id}`, { method: 'PUT', body }) : api('/announcements', { method: 'POST', body });
    },
    { invalidate: ['announcements'], success: existing ? 'Announcement updated' : 'Announcement posted', onSuccess: onDone },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Title" error={errors.title}>
        <Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      </Field>
      <Field label="Category" error={errors.category}>
        <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as AnnouncementCategory })}>
          {allowed.map((c) => (
            <option key={c} value={c}>
              {ANNOUNCEMENT_CATEGORY_LABELS[c]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Message" error={errors.body}>
        <Textarea rows={6} required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
      </Field>
      {f.category === 'placement' && (
        <Checkbox label="Committee only" hint="Hidden from students who are not committee members" checked={f.committee} onChange={(v) => setF({ ...f, committee: v })} />
      )}
      <Checkbox label="Pin to top" checked={f.pinned} onChange={(v) => setF({ ...f, pinned: v })} />
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {existing ? 'Save' : 'Post'}
        </Button>
      </div>
    </form>
  );
}
