import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage, platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, Table, Textarea, cx } from '../ui/kit';
import { fmtDate, timeAgo } from '../ui/format';
import { useLoad } from '../ui/useLoad';
import {
  AUDIENCES, KINDS, PHASES, audienceLabel, draftFrom, draftProblem, draftToBody, emptyDraft, kindMeta, matches, refNo, summarize,
} from './announcements/announcementLogic';
import {
  AlertTriangle, Archive, ArchiveRestore, Building2, CalendarClock, Check, Eye, Info, Megaphone, Pencil, Plus, Radio,
  RefreshCw, Search, Send, Sparkles, Trash2, Wrench, X,
} from 'lucide-react';

const PHASE_BADGE = {
  LIVE: { value: 'ACTIVE', label: 'Live' },
  SCHEDULED: { value: 'ONBOARDING', label: 'Scheduled' },
  ENDED: { value: 'NEVER', label: 'Ended' },
  ARCHIVED: { value: 'ARCHIVED', label: 'Archived' },
};

const DELIVERY_BADGE = {
  DELIVERED: { value: 'OK', label: 'Delivered' },
  PENDING: { value: 'STALE', label: 'Pending' },
  FAILED: { value: 'FAILED', label: 'Failed' },
  NOT_CONFIGURED: { value: 'NOT_CONFIGURED', label: 'Agent not set up' },
  WITHDRAWN: { value: 'ARCHIVED', label: 'Withdrawn' },
  NOT_TARGETED: { value: 'ARCHIVED', label: 'No longer targeted' },
};

const KIND_ICONS = { INFO: Info, FEATURE: Sparkles, UPDATE: RefreshCw, MAINTENANCE: Wrench, ALERT: AlertTriangle };

const shortDate = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function KindIcon({ kind, size = 'md' }) {
  const k = kindMeta(kind);
  const Icon = KIND_ICONS[k.value];
  return (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-lg text-white shadow-sm', size === 'lg' ? 'h-12 w-12' : 'h-9 w-9', k.tile)}>
      <Icon className={size === 'lg' ? 'h-6 w-6' : 'h-[18px] w-[18px]'} />
    </span>
  );
}

function KindChip({ kind }) {
  const k = kindMeta(kind);
  return <span className={cx('inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset', k.chip)}>{k.label}</span>;
}

function PhaseBadge({ phase }) {
  const b = PHASE_BADGE[phase] || { value: 'UNKNOWN', label: phase };
  return <Badge value={b.value} label={b.label} />;
}

/** How far it has got: clients that have the current text, out of those targeted. */
function DeliveryBar({ delivered = 0, targeted = 0 }) {
  const pct = targeted ? Math.round((delivered / targeted) * 100) : 0;
  return (
    <div className="w-36">
      <div className="flex justify-between gap-2 whitespace-nowrap text-xs tabular-nums">
        <span className="text-slate-600">{delivered}/{targeted} delivered</span>
        <span className="font-semibold text-slate-800">{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Delivered to clients" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cx('h-full rounded-full', pct === 100 ? 'bg-emerald-500' : 'bg-amber-500')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** The KPI strip: one ruled band rather than separate cards. */
function KpiStrip({ items }) {
  return (
    <dl className="grid gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(({ label, value, hint, icon: Icon, accent }) => (
        <div key={label} className="relative bg-white px-5 py-4">
          <span aria-hidden className={cx('absolute inset-y-0 left-0 w-[3px]', accent)} />
          <dt className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {label}
            <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </dt>
          <dd className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</dd>
          <dd className="mt-0.5 text-xs text-slate-500">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What a client's user sees; mirrors PlatformAnnouncements in the tenant apps. */
function PopupPreview({ draft, reference }) {
  const k = kindMeta(draft.kind);
  const facts = [['Reference', reference], ['Issued', shortDate(new Date().toISOString())], ['For', audienceLabel(draft.audience)]];
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Live preview
      </div>
      <div className="rounded-xl bg-slate-500/80 p-3">
        <div className="overflow-hidden rounded-lg bg-white shadow-xl">
          <div className="flex items-center gap-2 bg-slate-900 px-3 py-2">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#F5C742] text-[9px] font-extrabold text-slate-900">BB</span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200">BillBull notice</span>
          </div>
          <div className={cx('h-1', k.tile)} />
          <div className="flex items-start gap-3 px-4 py-3">
            <KindIcon kind={draft.kind} />
            <div className="min-w-0">
              <KindChip kind={draft.kind} />
              <div className={cx('mt-1 break-words font-semibold leading-snug', draft.title ? 'text-slate-900' : 'text-slate-400')}>{draft.title || 'Your title'}</div>
            </div>
          </div>
          <div className="grid grid-cols-3 divide-x divide-slate-200 border-y border-slate-200 bg-slate-50">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0 px-3 py-1.5">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">{label}</div>
                <div className="truncate text-[11px] font-medium text-slate-700">{value}</div>
              </div>
            ))}
          </div>
          <p className={cx('max-h-36 overflow-auto whitespace-pre-wrap break-words px-4 py-3 text-xs leading-relaxed', draft.message ? 'text-slate-700' : 'text-slate-400')}>{draft.message || 'Your message…'}</p>
          <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-4 py-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#F5C742] px-3 py-1.5 text-xs font-semibold text-slate-900">Got it <Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ step, title, children }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200">
      <header className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[11px] font-bold text-white">{step}</span>
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">{title}</h4>
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function Composer({ initial, editing, tenants, onClose, onSaved }) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [clientQuery, setClientQuery] = useState('');
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const problem = draftProblem(draft);
  const choosable = tenants.filter((t) => t.status !== 'ARCHIVED');
  const q = clientQuery.trim().toLowerCase();
  const shownClients = q ? choosable.filter((t) => `${t.name} ${t.code}`.toLowerCase().includes(q)) : choosable;

  const toggleTenant = (id) => setDraft((d) => ({
    ...d,
    tenantIds: d.tenantIds.includes(id) ? d.tenantIds.filter((x) => x !== id) : [...d.tenantIds, id],
  }));

  const save = async () => {
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const body = draftToBody(draft);
      const saved = editing ? await platformApi.updateAnnouncement(editing.id, body) : await platformApi.createAnnouncement(body);
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const recipients = draft.targetAll ? 'every client' : plural(draft.tenantIds.length, 'client');

  return (
    <Modal
      xwide
      title={editing ? `Edit announcement · ${refNo(editing.id)}` : 'New announcement'}
      onClose={onClose}
      footer={(
        <>
          <span className="mr-auto self-center text-xs text-slate-500">
            {problem || `Ready to send to ${recipients} · ${audienceLabel(draft.audience)}`}
          </span>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="accent" icon={Send} onClick={save} disabled={saving}>{saving ? 'Sending…' : editing ? 'Save and resend' : 'Publish'}</Button>
        </>
      )}
    >
      {editing && (
        <Alert kind="info">Clients get the new text within a minute. People who already dismissed it won&apos;t see it pop up again.</Alert>
      )}
      <Alert>{error}</Alert>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Section step="1" title="Content">
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-slate-700">Type</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {KINDS.map((k) => {
                  const Icon = KIND_ICONS[k.value];
                  const on = draft.kind === k.value;
                  return (
                    <label key={k.value} className={cx('flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border px-1 py-2.5 text-center text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-400', on ? 'border-slate-900 bg-slate-50 text-slate-900 ring-1 ring-slate-900' : 'border-slate-200 text-slate-500 hover:border-slate-300')}>
                      <input type="radio" name="kind" value={k.value} checked={on} onChange={set('kind')} className="sr-only" />
                      <span aria-hidden className={cx('inline-flex h-7 w-7 items-center justify-center rounded-md text-white', k.tile)}><Icon className="h-4 w-4" /></span>
                      {k.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <Field label="Title" hint={`${draft.title.trim().length}/150`}>
              <Input value={draft.title} onChange={set('title')} maxLength={150} placeholder="Please refresh your browser before using BillBull" />
            </Field>
            <Field label="Message" hint={`${draft.message.trim().length}/4000 · line breaks are kept`}>
              <Textarea value={draft.message} onChange={set('message')} rows={6} maxLength={4000} />
            </Field>
          </Section>

          <Section step="2" title="Recipients">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="mb-1.5 text-sm font-medium text-slate-700">Send to</div>
                <Segmented
                  size="md"
                  value={draft.targetAll ? 'ALL' : 'SOME'}
                  onChange={(v) => setDraft((d) => ({ ...d, targetAll: v === 'ALL' }))}
                  options={[{ key: 'ALL', label: 'Every client' }, { key: 'SOME', label: 'Chosen clients' }]}
                />
              </div>
              <Field label="Shown to" className="w-48">
                <Select value={draft.audience} onChange={set('audience')}>
                  {AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </Select>
              </Field>
            </div>
            {!draft.targetAll && (
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
                  <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <input type="search" value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} placeholder="Find a client…" aria-label="Find a client" className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none" />
                  <span className="whitespace-nowrap text-xs font-medium text-slate-500">{draft.tenantIds.length} selected</span>
                </div>
                <div className="max-h-40 divide-y divide-slate-100 overflow-auto">
                  {shownClients.length === 0 && <div className="px-3 py-3 text-xs text-slate-500">{choosable.length ? 'Nothing matches.' : 'No clients yet.'}</div>}
                  {shownClients.map((t) => (
                    <label key={t.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-amber-50/50">
                      <input type="checkbox" className="accent-slate-900" checked={draft.tenantIds.includes(t.id)} onChange={() => toggleTenant(t.id)} />
                      <span className="min-w-0 flex-1 truncate">{t.name}</span>
                      <span className="font-mono text-xs text-slate-400">{t.code}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </Section>

          <Section step="3" title="Schedule">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Show from" hint="Blank = now">
                <Input type="datetime-local" value={draft.startsAt} onChange={set('startsAt')} />
              </Field>
              <Field label="Stop showing at" hint="Blank = until archived">
                <Input type="datetime-local" value={draft.endsAt} onChange={set('endsAt')} />
              </Field>
            </div>
          </Section>
        </div>
        <div className="lg:sticky lg:top-16">
          <PopupPreview draft={draft} reference={editing ? refNo(editing.id) : 'On publish'} />
        </div>
      </div>
    </Modal>
  );
}

/** One announcement in a side panel, with a row per client. */
function Details({ id, version, canEdit, onClose, onEdit, onArchive, onRepublish, onDelete }) {
  const { data, loading, error } = useLoad(() => platformApi.announcement(id), [id, version]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const clients = data?.clients || [];
  const failed = clients.filter((c) => c.delivery === 'FAILED' && c.deliveryError);

  return (
    <div className="bb-fade fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Announcement">
      <button type="button" className="flex-1 cursor-default" aria-hidden="true" tabIndex={-1} onClick={onClose} />
      <div className="bb-rise flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        <header className="flex items-center justify-between gap-3 bg-slate-900 px-5 py-3 text-white">
          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-semibold">{refNo(id)}</span>
            {data && <PhaseBadge phase={data.phase} />}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-slate-300 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-auto p-5">
          <Alert>{error}</Alert>
          {loading && !data ? <Spinner /> : data && (
            <>
              <div className="flex items-start gap-3.5">
                <KindIcon kind={data.kind} size="lg" />
                <div className="min-w-0">
                  <KindChip kind={data.kind} />
                  <h3 className="mt-1 break-words text-lg font-semibold text-slate-900">{data.title}</h3>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
                {[
                  ['Published', `${fmtDate(data.publishedAt)} · ${data.createdBy || '—'}`],
                  ['Last edit', data.version > 1 ? `${fmtDate(data.updatedAt)} · ${data.updatedBy || '—'}` : 'Not changed'],
                  ['Shows from', data.startsAt ? fmtDate(data.startsAt) : 'Publication'],
                  ['Stops showing', data.endsAt ? fmtDate(data.endsAt) : 'When archived'],
                  ['Shown to', audienceLabel(data.audience)],
                  ['Seen by', `${plural(data.seenUsers || 0, 'user')} · ${plural(data.seenClients || 0, 'client')}`],
                ].map(([label, value]) => (
                  <div key={label} className="bg-white px-3 py-2">
                    <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{label}</dt>
                    <dd className="mt-0.5 break-words text-sm text-slate-800">{value}</dd>
                  </div>
                ))}
              </dl>

              <div>
                <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">Message</h4>
                <p className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-700">{data.message}</p>
              </div>

              <div>
                <div className="mb-2 flex items-end justify-between gap-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Delivery by client</h4>
                  <DeliveryBar delivered={data.deliveredClients} targeted={data.targetedClients} />
                </div>
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <Table
                    rowKey={(r) => r.tenantId}
                    columns={[
                      { key: 'name', label: 'Client', render: (r) => <Link to={`/tenants/${r.tenantId}`} className="font-medium hover:underline">{r.name}</Link> },
                      { key: 'delivery', label: 'Delivery', render: (r) => {
                        const b = DELIVERY_BADGE[r.delivery] || { value: 'UNKNOWN', label: r.delivery };
                        return <span title={r.deliveryError || ''}><Badge value={b.value} label={b.label} /></span>;
                      } },
                      { key: 'seenUsers', label: 'Seen by', className: 'whitespace-nowrap', render: (r) => plural(r.seenUsers, 'user') },
                      { key: 'lastSeenAt', label: 'Last seen', className: 'whitespace-nowrap', render: (r) => (r.lastSeenAt ? timeAgo(r.lastSeenAt) : '—') },
                      { key: 'reportedAt', label: 'Counts from', className: 'whitespace-nowrap', render: (r) => (r.reportedAt ? timeAgo(r.reportedAt) : '—') },
                    ]}
                    rows={clients}
                    empty="No clients are targeted."
                  />
                </div>
              </div>
              {failed.length > 0 && <Alert kind="warn">{failed.map((c) => `${c.name}: ${c.deliveryError}`).join(' · ')}</Alert>}
            </>
          )}
        </div>

        {canEdit && data && (
          <footer className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
            <Button variant="ghost" icon={Trash2} className="mr-auto text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => onDelete(data)}>Delete</Button>
            {data.status === 'ARCHIVED'
              ? <Button variant="secondary" icon={ArchiveRestore} onClick={() => onRepublish(data)}>Republish</Button>
              : <Button variant="secondary" icon={Archive} onClick={() => onArchive(data)}>Archive</Button>}
            <Button icon={Pencil} onClick={() => onEdit(data)}>Edit</Button>
          </footer>
        )}
      </div>
    </div>
  );
}

function RowAction({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      // The row itself opens the side panel.
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title={label}
      aria-label={label}
      className={cx('rounded-md p-1.5 text-slate-500 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400', danger ? 'hover:bg-red-50 hover:text-red-600' : 'hover:bg-slate-100 hover:text-slate-900')}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export default function AnnouncementsPage() {
  const { user } = useAuth();
  const canEdit = hasRole(user, 'OPERATOR');
  const { data, loading, error, reload } = useLoad(() => platformApi.announcements(), []);
  const { data: tenants } = useLoad(() => platformApi.tenants(false), []);
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState('ALL');
  const [kind, setKind] = useState('ALL');
  const [composer, setComposer] = useState(null); // { initial, editing }
  const [viewing, setViewing] = useState(null);
  const [changes, setChanges] = useState(0); // re-reads the open side panel after an action
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [syncing, setSyncing] = useState(false);

  const list = useMemo(() => data || [], [data]);
  const rows = useMemo(() => list.filter((a) => matches(a, query, phase, kind)), [list, query, phase, kind]);
  const totals = summarize(list);
  const activeClients = (tenants || []).filter((t) => t.status !== 'ARCHIVED').length;

  const act = async (fn, done) => {
    setActionError('');
    setNotice('');
    try {
      await fn();
      if (done) setNotice(done);
      setChanges((n) => n + 1);
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  const edit = (a) => {
    setViewing(null);
    setComposer({ initial: draftFrom(a), editing: a });
  };
  const archive = (a) => act(() => platformApi.archiveAnnouncement(a.id), 'Archived. Clients stop showing it within a minute.');
  const republish = (a) => act(() => platformApi.republishAnnouncement(a.id), 'Live again.');
  const remove = (a) => {
    if (!window.confirm(`Delete "${a.title}"? It disappears from every client and from this list.`)) return;
    setViewing(null);
    act(() => platformApi.deleteAnnouncement(a.id), 'Deleted. Clients drop it within a minute.');
  };

  const syncNow = async () => {
    setSyncing(true);
    await act(async () => {
      const r = await platformApi.syncAnnouncements();
      setNotice(`Sent to ${plural(r.sent, 'client')}${r.failed ? `; ${r.failed} could not be reached` : ''}.`);
    });
    setSyncing(false);
  };

  const columns = [
    { key: 'ref', label: 'Number', className: 'whitespace-nowrap', render: (a) => <span className="font-mono text-xs font-semibold text-slate-500">{refNo(a.id)}</span> },
    { key: 'title', label: 'Announcement', className: 'w-full', render: (a) => (
      <button type="button" onClick={(e) => { e.stopPropagation(); setViewing(a.id); }} className="flex w-full min-w-56 items-start gap-3 text-left">
        <KindIcon kind={a.kind} />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-900">{a.title}</span>
            <KindChip kind={a.kind} />
          </span>
          <span className="mt-0.5 line-clamp-1 text-xs text-slate-500">{a.message}</span>
        </span>
      </button>
    ) },
    { key: 'to', label: 'Recipients', render: (a) => (
      <div className="w-36">
        <div className="truncate font-medium text-slate-700" title={a.targetAll ? '' : (a.tenantNames || []).join(', ')}>
          {a.targetAll ? 'Every client' : `${(a.tenantNames || []).slice(0, 2).join(', ')}${a.tenantNames?.length > 2 ? ` +${a.tenantNames.length - 2}` : ''}`}
        </div>
        <div className="text-xs text-slate-500">{audienceLabel(a.audience)}</div>
      </div>
    ) },
    { key: 'reach', label: 'Reach', render: (a) => (
      <div>
        {a.phase === 'LIVE' || a.phase === 'SCHEDULED'
          ? <DeliveryBar delivered={a.deliveredClients} targeted={a.targetedClients} />
          : <div className="w-36 text-xs text-slate-400">No longer showing</div>}
        <div className="mt-1 whitespace-nowrap text-xs text-slate-500">Seen by {plural(a.seenUsers, 'user')} · {plural(a.seenClients, 'client')}</div>
      </div>
    ) },
    { key: 'phase', label: 'Status', render: (a) => <PhaseBadge phase={a.phase} /> },
    { key: 'publishedAt', label: 'Published', className: 'whitespace-nowrap', render: (a) => (
      <div title={`${fmtDate(a.publishedAt)}${a.createdBy ? ` by ${a.createdBy}` : ''}`}>
        <div className="tabular-nums text-slate-700">{shortDate(a.publishedAt)}</div>
        <div className="max-w-32 truncate text-xs text-slate-500">{a.createdBy || '—'}</div>
      </div>
    ) },
    { key: 'actions', label: 'Actions', className: 'text-right whitespace-nowrap', render: (a) => (
      <div className="flex justify-end gap-0.5">
        <RowAction icon={Eye} label="View" onClick={() => setViewing(a.id)} />
        {canEdit && (
          <>
            <RowAction icon={Pencil} label="Edit" onClick={() => edit(a)} />
            {a.status === 'ARCHIVED'
              ? <RowAction icon={ArchiveRestore} label="Republish" onClick={() => republish(a)} />
              : <RowAction icon={Archive} label="Archive" onClick={() => archive(a)} />}
            <RowAction icon={Trash2} label="Delete" danger onClick={() => remove(a)} />
          </>
        )}
      </div>
    ) },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Megaphone}
        title="Announcements"
        subtitle="Tell every client, or chosen ones, about new features, updates or maintenance. It pops up once for each user the next time they open BillBull."
        actions={canEdit && (
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={syncNow} disabled={syncing}>{syncing ? 'Sending…' : 'Send to clients now'}</Button>
            <Button variant="accent" icon={Plus} onClick={() => setComposer({ initial: emptyDraft(), editing: null })}>New announcement</Button>
          </>
        )}
      />
      <KpiStrip
        items={[
          { label: 'Live now', value: totals.live, hint: 'Showing to people who have not seen them', icon: Radio, accent: 'bg-emerald-500' },
          { label: 'Scheduled', value: totals.scheduled, hint: `${plural(totals.sent, 'announcement')} in total`, icon: CalendarClock, accent: 'bg-sky-500' },
          { label: 'Times seen', value: totals.seen, hint: 'Logins that have read one', icon: Eye, accent: 'bg-violet-500' },
          { label: 'Active clients', value: activeClients, hint: 'Reached by “every client”', icon: Building2, accent: 'bg-[#F5C742]' },
        ]}
      />
      <Alert>{error || actionError}</Alert>
      <Alert kind="success">{notice}</Alert>
      <Card flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <Segmented
            value={phase}
            onChange={setPhase}
            options={PHASES.map((p) => ({
              key: p.value,
              label: p.value === 'ALL' ? 'All' : p.label,
              count: p.value === 'ALL' ? list.length : list.filter((a) => a.phase === p.value).length,
            }))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search number, title or client…" aria-label="Search announcements" className="!w-64 !py-1.5" />
            <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type" className="!w-40 !py-1.5">
              <option value="ALL">All types</option>
              {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </Select>
          </div>
        </div>
        {loading && !data && <div className="p-5"><Spinner /></div>}
        {!(loading && !data) && rows.length === 0 && (
          <EmptyState
            icon={Megaphone}
            title={list.length ? 'Nothing matches.' : 'No announcements yet.'}
            action={list.length > 0
              ? <Button size="sm" variant="secondary" onClick={() => { setQuery(''); setPhase('ALL'); setKind('ALL'); }}>Clear filters</Button>
              : null}
          />
        )}
        {rows.length > 0 && <Table columns={columns} rows={rows} onRowClick={(a) => setViewing(a.id)} />}
        <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-2 text-xs text-slate-500">
          Showing {rows.length} of {plural(list.length, 'announcement')}
        </div>
      </Card>
      {composer && (
        <Composer
          initial={composer.initial}
          editing={composer.editing}
          tenants={tenants || []}
          onClose={() => setComposer(null)}
          onSaved={() => {
            setComposer(null);
            setNotice(composer.editing ? 'Saved. Clients get the new text within a minute.' : 'Published. It reaches clients within a minute.');
            reload();
          }}
        />
      )}
      {viewing && (
        <Details
          id={viewing}
          version={changes}
          canEdit={canEdit}
          onClose={() => setViewing(null)}
          onEdit={edit}
          onArchive={archive}
          onRepublish={republish}
          onDelete={remove}
        />
      )}
    </div>
  );
}
