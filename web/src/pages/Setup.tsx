import { useState, type FormEvent } from 'react';
import { Badge, Button, Checkbox, ConfirmButton, Empty, ErrorBanner, Field, Input, Modal, Segmented, Spinner, Textarea, useToast } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAction, useSetup } from '../lib/queries';
import type { Classroom, Course, SessionSlot } from '../lib/types';

type Tab = 'courses' | 'classrooms' | 'sessions';
type Item = Course | Classroom | SessionSlot;

interface FieldDef {
  key: string;
  label: string;
  type?: 'text' | 'time' | 'number';
  required?: boolean;
  placeholder?: string;
  upper?: boolean;
}

const DEFS: Record<Tab, { title: string; singular: string; fields: FieldDef[]; bulkHint: string; bulkExample: string; columns: string[] }> = {
  courses: {
    title: 'Courses',
    singular: 'course',
    fields: [
      { key: 'course_code', label: 'Course ID / code', required: true, placeholder: 'G505', upper: true },
      { key: 'course_name', label: 'Course name', required: true, placeholder: 'Statistics & Basic Econometrics' },
      { key: 'default_faculty', label: 'Default faculty (optional)', placeholder: 'Prof. S. Narayanan' },
    ],
    bulkHint: 'One per line: code, name, faculty (faculty optional)',
    bulkExample: 'G505, Statistics & Basic Econometrics, Prof. S. Narayanan\nG501, Financial Accounting',
    columns: ['course_code', 'course_name', 'default_faculty'],
  },
  classrooms: {
    title: 'Classrooms',
    singular: 'classroom',
    fields: [
      { key: 'room', label: 'Room number / name', required: true, placeholder: 'LT-1' },
      { key: 'building', label: 'Building (optional)', placeholder: 'Academic Block A' },
      { key: 'capacity', label: 'Capacity (optional)', type: 'number', placeholder: '120' },
    ],
    bulkHint: 'One per line: room, building, capacity (building and capacity optional)',
    bulkExample: 'LT-1, Academic Block A, 120\nLT-2, Academic Block A, 120\nSeminar Hall 2',
    columns: ['room', 'building', 'capacity'],
  },
  sessions: {
    title: 'Sessions',
    singular: 'session',
    fields: [
      { key: 'label', label: 'Name', required: true, placeholder: 'Session 1' },
      { key: 'start_time', label: 'Start time', type: 'time', required: true },
      { key: 'end_time', label: 'End time', type: 'time', required: true },
    ],
    bulkHint: 'One per line: name, start (HH:MM), end (HH:MM)',
    bulkExample: 'Session 1, 09:00, 10:15\nSession 2, 10:30, 11:45',
    columns: ['label', 'start_time', 'end_time'],
  },
};

const blank = (tab: Tab): Record<string, string> => Object.fromEntries(DEFS[tab].fields.map((f) => [f.key, '']));

function toBody(tab: Tab, f: Record<string, string>, active = true) {
  const out: Record<string, unknown> = {};
  for (const d of DEFS[tab].fields) {
    const v = (f[d.key] ?? '').trim();
    out[d.key] = d.type === 'number' ? (v ? Number(v) : null) : v || null;
  }
  if (tab !== 'sessions') out.active = active;
  return out;
}

export function SetupPage() {
  const [tab, setTab] = useState<Tab>('courses');
  const [editing, setEditing] = useState<Item | 'new' | 'bulk' | null>(null);
  const q = useSetup();
  const def = DEFS[tab];
  const items = (q.data?.[tab] ?? []) as Item[];
  const remove = useAction((id: number) => api(`/setup/${tab}/${id}`, { method: 'DELETE' }), { invalidate: ['setup', 'courses'], success: 'Removed' });

  return (
    <div className="page narrow-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Timetable setup</p>
          <h1>Courses, classrooms & sessions</h1>
        </div>
      </header>
      <p className="muted small">
        These lists fill in the class form: pick a course ID to fill its name and faculty, pick a classroom, or pick a session to set the start
        and end time. Editing an entry here doesn't change classes that are already scheduled.
      </p>
      <div className="toolbar">
        <Segmented<Tab>
          label="List"
          value={tab}
          onChange={(t) => (setTab(t), setEditing(null))}
          options={(Object.keys(DEFS) as Tab[]).map((t) => ({ value: t, label: `${DEFS[t].title}${q.data ? ` (${q.data[t].length})` : ''}` }))}
        />
        <span style={{ flex: 1 }} />
        <Button size="sm" onClick={() => setEditing('bulk')}>
          Paste list
        </Button>
        <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
          Add {def.singular}
        </Button>
      </div>

      <ErrorBanner error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty title={`No ${def.title.toLowerCase()} yet`}>
          Add them one by one, or paste a list from a spreadsheet.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {def.fields.map((f) => (
                  <th key={f.key}>{f.label.replace(' (optional)', '')}</th>
                ))}
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const row = it as unknown as Record<string, unknown>;
                return (
                  <tr key={it.id} className={row.active === false ? 'is-inactive' : ''}>
                    {def.columns.map((c, i) => (
                      <td key={c}>
                        {i === 0 ? <strong>{String(row[c] ?? '')}</strong> : row[c] === null || row[c] === '' ? <span className="muted">—</span> : String(row[c])}
                        {i === 0 && row.active === false && (
                          <>
                            {' '}
                            <Badge>Hidden</Badge>
                          </>
                        )}
                      </td>
                    ))}
                    <td className="row-actions">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(it)}>
                        Edit
                      </Button>
                      <ConfirmButton size="sm" variant="ghost" onConfirm={() => remove.mutate(it.id)} confirmLabel="Remove?">
                        Remove
                      </ConfirmButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'bulk' ? `Paste ${def.title.toLowerCase()}` : editing === 'new' ? `Add ${def.singular}` : `Edit ${def.singular}`}
      >
        {editing === 'bulk' ? (
          <BulkForm tab={tab} onDone={() => setEditing(null)} />
        ) : editing !== null ? (
          <ItemForm key={`${tab}-${editing === 'new' ? 'new' : editing.id}`} tab={tab} existing={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />
        ) : null}
      </Modal>
    </div>
  );
}

function ItemForm({ tab, existing, onDone }: { tab: Tab; existing?: Item; onDone: () => void }) {
  const def = DEFS[tab];
  const [f, setF] = useState<Record<string, string>>(() =>
    existing ? Object.fromEntries(def.fields.map((d) => [d.key, String((existing as unknown as Record<string, unknown>)[d.key] ?? '')])) : blank(tab),
  );
  const [active, setActive] = useState(existing && 'active' in existing ? existing.active : true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAction(
    () =>
      existing
        ? api(`/setup/${tab}/${existing.id}`, { method: 'PUT', body: toBody(tab, f, active) })
        : api(`/setup/${tab}`, { method: 'POST', body: toBody(tab, f, active) }),
    { invalidate: ['setup', 'courses'], success: existing ? 'Saved' : 'Added', onSuccess: onDone },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && setErrors(err.fieldErrors) });
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      {def.fields.map((d) => (
        <Field key={d.key} label={d.label} error={errors[d.key]}>
          <Input
            type={d.type ?? 'text'}
            required={d.required}
            min={d.type === 'number' ? 1 : undefined}
            value={f[d.key]}
            placeholder={d.placeholder}
            onChange={(e) => setF({ ...f, [d.key]: d.upper ? e.target.value.toUpperCase() : e.target.value })}
          />
        </Field>
      ))}
      {tab !== 'sessions' && (
        <Checkbox label="Show in the class form" hint="Untick to hide an old entry without deleting it" checked={active} onChange={setActive} />
      )}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {existing ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  );
}

function BulkForm({ tab, onDone }: { tab: Tab; onDone: () => void }) {
  const def = DEFS[tab];
  const toast = useToast();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((p) => p.trim().replace(/^"|"$/g, ''));
      return toBody(tab, Object.fromEntries(def.fields.map((d, i) => [d.key, parts[i] ?? ''])));
    });
  const save = useAction(() => api<{ created: number; skipped: string[] }>(`/setup/${tab}/bulk`, { method: 'POST', body: { items: rows } }), {
    invalidate: ['setup', 'courses'],
    onSuccess: (r) => {
      toast(`Added ${r.created}${r.skipped.length ? `, ${r.skipped.length} already existed` : ''}`);
      onDone();
    },
  });
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        save.mutate(undefined, { onError: (err) => setError(err.message) });
      }}
    >
      <Field label={def.bulkHint} hint={`${rows.length} rows detected. You can paste straight from Excel or Google Sheets.`}>
        <Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder={def.bulkExample} />
      </Field>
      {error && <div className="banner banner-error">{error}</div>}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!rows.length}>
          Add {rows.length || ''}
        </Button>
      </div>
    </form>
  );
}
