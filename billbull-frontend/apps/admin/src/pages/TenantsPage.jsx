import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Building2, LayoutGrid, List, Monitor, Plus, RefreshCw, Search, Server, Users } from 'lucide-react';
import { platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Alert, Avatar, Badge, Button, Card, EmptyState, Input, PageHeader, Segmented, Spinner, Table, cx } from '../ui/kit';
import { timeAgo } from '../ui/format';
import { useLoad } from '../ui/useLoad';

export const filterTenants = (tenants, query, status) => {
  const q = query.trim().toLowerCase();
  return tenants.filter((t) =>
    (!status || t.status === status)
    && (!q || [t.code, t.name, t.appUrl, t.serverLabel, t.planCode].some((v) => (v || '').toLowerCase().includes(q))));
};

const STATUSES = ['ONBOARDING', 'ACTIVE', 'READ_ONLY', 'SUSPENDED', 'ARCHIVED'];
const VIEW_KEY = 'bb.admin.clientsView';
const readView = () => {
  try { return localStorage.getItem(VIEW_KEY) || 'table'; } catch { return 'table'; }
};

const HEALTH_DOT = { UP: 'bg-emerald-500', DEGRADED: 'bg-amber-500', STALE: 'bg-amber-500', DOWN: 'bg-red-500', UNREACHABLE: 'bg-red-500', AUTH_FAILED: 'bg-red-500' };

function SyncState({ t }) {
  if (!t.syncPending) return <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />In sync</span>;
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs', t.lastSyncError ? 'text-red-600' : 'text-amber-700')} title={t.lastSyncError || ''}>
      <span className={cx('h-1.5 w-1.5 rounded-full', t.lastSyncError ? 'bg-red-500' : 'bg-amber-500')} />
      {t.lastSyncError ? 'Sync failed' : 'Sync pending'}
    </span>
  );
}

function ClientCard({ t }) {
  return (
    <Link to={`/tenants/${t.id}`} className="group flex flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
      <div className="flex items-start gap-3">
        <span className="relative">
          <Avatar name={t.name} seed={t.code} size="lg" />
          <span className={cx('absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-white', HEALTH_DOT[t.healthStatus] || 'bg-slate-300')} title={`Health: ${t.healthStatus || 'unknown'}`} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-slate-900">{t.name}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-600" />
          </div>
          <div className="truncate font-mono text-xs text-slate-500">{t.code}</div>
        </div>
        <Badge value={t.status} />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-slate-50 py-2">
          <div className="text-sm font-semibold tabular-nums text-slate-800">{t.health?.activeUsers ?? '—'}</div>
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Users</div>
        </div>
        <div className="rounded-lg bg-slate-50 py-2">
          <div className="text-sm font-semibold tabular-nums text-slate-800">{t.health?.terminals ?? '—'}</div>
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Terminals</div>
        </div>
        <div className="rounded-lg bg-slate-50 py-2">
          <div className="truncate px-1 text-sm font-semibold text-slate-800">{t.planName || '—'}</div>
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Plan</div>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
        <SyncState t={t} />
        <span className="flex items-center gap-1 truncate"><Server className="h-3 w-3" />{t.serverLabel || '—'}</span>
        <span className="whitespace-nowrap">{timeAgo(t.healthAt)}</span>
      </div>
    </Link>
  );
}

export default function TenantsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [includeArchived, setIncludeArchived] = useState(false);
  const { data, loading, error, reload } = useLoad(() => platformApi.tenants(includeArchived), [includeArchived]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [view, setViewState] = useState(readView);
  const rows = useMemo(() => filterTenants(data || [], query, status), [data, query, status]);
  const counts = useMemo(() => (data || []).reduce((m, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }), {}), [data]);

  const setView = (v) => {
    setViewState(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* per-viewer convenience only */ }
  };

  const chips = [{ key: '', label: 'All', count: (data || []).length }, ...STATUSES
    .filter((s) => counts[s] || s === status)
    .map((s) => ({ key: s, label: s.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), count: counts[s] || 0 }))];

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Building2}
        title="Clients"
        subtitle="The client registry. Each client runs its own backend and database."
        actions={(
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={reload} disabled={loading}>Refresh</Button>
            {hasRole(user, 'OPERATOR') && <Button variant="accent" icon={Plus} onClick={() => navigate('/tenants/new')}>New client</Button>}
          </>
        )}
      />
      <Alert>{error}</Alert>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented options={chips} value={status} onChange={setStatus} />
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="accent-amber-500" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} /> Show archived
        </label>
        <div className="ml-auto flex items-center gap-2">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search code, name, server…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search clients" />
          </div>
          <Segmented
            options={[{ key: 'table', label: '', icon: List, ariaLabel: 'Table view' }, { key: 'grid', label: '', icon: LayoutGrid, ariaLabel: 'Card view' }]}
            value={view}
            onChange={setView}
          />
        </div>
      </div>

      {loading && !data ? <Spinner /> : view === 'grid' ? (
        rows.length === 0
          ? <Card><EmptyState icon={Building2} title="No clients match.">Try a different search or status.</EmptyState></Card>
          : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{rows.map((t) => <ClientCard key={t.id} t={t} />)}</div>
      ) : (
        <Card flush>
          <Table
            onRowClick={(t) => navigate(`/tenants/${t.id}`)}
            empty="No clients match."
            columns={[
              { key: 'name', label: 'Client', className: 'pl-5', render: (t) => (
                <div className="flex items-center gap-3">
                  <span className="relative">
                    <Avatar name={t.name} seed={t.code} />
                    <span className={cx('absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white', HEALTH_DOT[t.healthStatus] || 'bg-slate-300')} />
                  </span>
                  <div className="min-w-0">
                    <Link to={`/tenants/${t.id}`} className="font-medium text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>{t.name}</Link>
                    <div className="font-mono text-xs text-slate-500">{t.code}</div>
                  </div>
                </div>
              ) },
              { key: 'status', label: 'Status', render: (t) => <Badge value={t.status} /> },
              { key: 'plan', label: 'Plan', render: (t) => (t.planName ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{t.planName}</span> : <span className="text-slate-400">—</span>) },
              { key: 'health', label: 'Health', render: (t) => (
                <div>
                  <Badge value={t.healthStatus || 'UNKNOWN'} />
                  <div className="mt-1 text-xs text-slate-500">{timeAgo(t.healthAt)}</div>
                </div>
              ) },
              { key: 'sync', label: 'Sync', render: (t) => <SyncState t={t} /> },
              { key: 'usage', label: 'Users · Terminals', render: (t) => (t.health ? (
                <span className="inline-flex items-center gap-3 text-slate-700">
                  <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5 text-slate-400" />{t.health.activeUsers ?? '—'}</span>
                  <span className="inline-flex items-center gap-1"><Monitor className="h-3.5 w-3.5 text-slate-400" />{t.health.terminals ?? '—'}</span>
                </span>
              ) : '—') },
              { key: 'server', label: 'Server', className: 'pr-5', render: (t) => <span className="text-slate-600">{t.serverLabel || '—'}</span> },
            ]}
            rows={rows}
          />
        </Card>
      )}
    </div>
  );
}
