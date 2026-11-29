import { Link, useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, Building2, Bug, CheckCircle2, Cpu, Database, GitBranch, HardDrive,
  HeartPulse, LayoutDashboard, MemoryStick, MonitorSmartphone, PauseCircle, Plus, Receipt, RefreshCw,
  ScrollText, ShieldAlert, Store, Users,
} from 'lucide-react';
import { platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Alert, Avatar, Badge, Button, Card, EmptyState, IconTile, PageHeader, Spinner, Stat, cx, statusTone } from '../ui/kit';
import { fmtDate, timeAgo } from '../ui/format';
import { useLoad } from '../ui/useLoad';
import { DEFAULT_FILTERS, filtersToParams } from './errors/errorLogic';

const KIND = {
  HEALTH: { label: 'Health', icon: HeartPulse, tone: 'red' },
  SYNC: { label: 'Sync', icon: RefreshCw, tone: 'amber' },
  MIGRATION: { label: 'Migrations', icon: Database, tone: 'violet' },
  MEMORY: { label: 'Memory', icon: MemoryStick, tone: 'amber' },
  DISK: { label: 'Disk', icon: HardDrive, tone: 'amber' },
  BACKUP: { label: 'Backup', icon: HardDrive, tone: 'sky' },
  ERRORS: { label: 'Errors', icon: Bug, tone: 'red' },
};
const kindLink = (r) => (r.kind === 'ERRORS' ? `/tenants/${r.tenantId}/errors`
  : r.kind === 'BACKUP' ? `/tenants/${r.tenantId}/backups`
    : r.kind === 'HEALTH' || r.kind === 'MEMORY' || r.kind === 'DISK' ? `/tenants/${r.tenantId}/health`
      : `/tenants/${r.tenantId}`);

const BAR = { green: 'bg-emerald-500', amber: 'bg-amber-400', red: 'bg-red-500', slate: 'bg-slate-300' };

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

/** A stacked distribution bar with a legend, e.g. clients by health. */
function Distribution({ entries, total }) {
  if (!total) return <p className="text-sm text-slate-400">No clients reporting yet.</p>;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
        {entries.map(([k, v]) => <div key={k} className={BAR[statusTone(k)]} style={{ width: `${(v / total) * 100}%` }} title={`${k}: ${v}`} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {entries.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
            <Badge value={k} />
            <span className="text-sm font-semibold tabular-nums text-slate-700">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Metric({ icon: Icon, label, value, tone }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-slate-50/80 px-3 py-2.5">
      <IconTile icon={Icon} tone={tone || 'slate'} size="sm" />
      <div className="min-w-0">
        <div className="text-lg font-semibold leading-tight tabular-nums text-slate-900">{value}</div>
        <div className="truncate text-[11px] text-slate-500">{label}</div>
      </div>
    </div>
  );
}

/** Versions as chips; the most common one is the baseline, anything else is drift. */
function VersionList({ map, format, emptyText }) {
  const entries = Object.entries(map || {}).sort((a, b) => b[1].length - a[1].length);
  if (entries.length === 0) return <p className="text-sm text-slate-400">{emptyText}</p>;
  return (
    <ul className="space-y-3">
      {entries.map(([v, codes], i) => (
        <li key={v} className={cx('rounded-xl border px-3 py-2.5', i === 0 ? 'border-slate-200 bg-white' : 'border-amber-200 bg-amber-50/50')}>
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-xs font-medium text-slate-800">{format(v)}</span>
            <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold', i === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-100 text-amber-800')}>
              {i === 0 ? (entries.length > 1 ? 'Most clients' : 'All clients') : 'Drift'}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {codes.map((c) => <span key={c} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">{c}</span>)}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => platformApi.dashboard(), []);
  // Side panels: each fails quietly, the dashboard itself must still render.
  const live = useLoad(() => platformApi.liveClients(false).catch(() => null), []);
  const errs = useLoad(() => platformApi.errors({ ...filtersToParams(DEFAULT_FILTERS), size: 1 }).catch(() => null), []);

  if (loading && !data) return <Spinner />;
  const d = data || {};
  const healthEntries = Object.entries(d.byHealth || {}).sort((a, b) => b[1] - a[1]);
  const statusEntries = Object.entries(d.byStatus || {}).sort((a, b) => b[1] - a[1]);
  const unhealthy = healthEntries.filter(([k]) => k !== 'UP').reduce((n, [, v]) => n + v, 0);
  const restricted = (d.byStatus?.SUSPENDED ?? 0) + (d.byStatus?.READ_ONLY ?? 0);
  const attention = d.attention || [];
  const lt = live.data?.totals;
  const es = errs.data?.summary;
  const refreshAll = () => { reload(); live.reload(); errs.reload(); };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        eyebrow={`${greeting()}, ${(user?.email || '').split('@')[0]} · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`}
        title="Dashboard"
        subtitle="Every BillBull client at a glance: fleet state, what is happening right now and what needs you."
        actions={(
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={refreshAll} disabled={loading}>Refresh</Button>
            {hasRole(user, 'OPERATOR') && <Button variant="accent" icon={Plus} onClick={() => navigate('/tenants/new')}>New client</Button>}
          </>
        )}
      />
      <Alert>{error}</Alert>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat icon={Building2} label="Clients" value={d.tenantCount ?? 0} hint="Registered, excluding archived" to="/tenants" />
        <Stat icon={CheckCircle2} label="Active" value={d.byStatus?.ACTIVE ?? 0} tone="green" hint={`${d.byStatus?.ONBOARDING ?? 0} onboarding`} to="/tenants" />
        <Stat icon={PauseCircle} label="Suspended / read-only" value={restricted} tone={restricted ? 'amber' : undefined} hint="Restricted by the platform" to="/tenants" />
        <Stat icon={ShieldAlert} label="Not healthy" value={unhealthy} tone={unhealthy ? 'red' : 'green'} hint={unhealthy ? 'Down, degraded or not reporting' : 'Every client reports UP'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          icon={Activity}
          title="Right now"
          subtitle="Live sign-ins and tills across all clients"
          actions={<Link to="/live" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900">Live clients <ArrowRight className="h-3 w-3" /></Link>}
        >
          {live.loading && !live.data ? <div className="h-[116px] animate-pulse rounded-xl bg-slate-100" /> : !lt ? (
            <p className="text-sm text-slate-400">Live data is not available right now.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <Metric icon={Store} label="Clients with someone online" value={`${lt.clientsOnline ?? 0} / ${lt.clients ?? 0}`} tone={lt.clientsOnline ? 'green' : undefined} />
              <Metric icon={MonitorSmartphone} label={`Devices · ${lt.peopleOnline ?? 0} people`} value={lt.devicesOnline ?? 0} tone="sky" />
              <Metric icon={Cpu} label="POS tills online" value={`${lt.terminalsOnline ?? 0} / ${lt.terminalsTotal ?? 0}`} tone="amber" />
              <Metric icon={Receipt} label="Invoices today" value={lt.invoicesToday ?? 0} tone="violet" />
            </div>
          )}
        </Card>
        <Card
          icon={Bug}
          title="Errors"
          subtitle="Open faults, last 7 days"
          actions={<Link to="/errors" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900">Error logs <ArrowRight className="h-3 w-3" /></Link>}
        >
          {errs.loading && !errs.data ? <div className="h-[116px] animate-pulse rounded-xl bg-slate-100" /> : !es ? (
            <p className="text-sm text-slate-400">Error summary is not available right now.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <Metric icon={AlertTriangle} label="Open faults" value={es.openFaults ?? 0} tone={es.openFaults ? 'amber' : 'green'} />
              <Metric icon={ShieldAlert} label="Open critical" value={es.openCritical ?? 0} tone={es.openCritical ? 'red' : 'green'} />
              <Metric icon={Activity} label="Occurrences, 24 h" value={es.faultEvents24h ?? 0} />
              <Metric icon={Users} label="Clients affected, 24 h" value={es.clientsAffected24h ?? 0} tone={es.clientsAffected24h ? 'amber' : 'green'} />
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          icon={AlertTriangle}
          title={<span className="flex items-center gap-2">Needs attention {attention.length > 0 && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200">{attention.length}</span>}</span>}
          subtitle="Health, sync, backups and errors that are off"
          flush
        >
          {attention.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="All clear">Nothing needs attention right now.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {attention.map((r) => {
                const k = KIND[r.kind] || { label: r.kind, icon: AlertTriangle, tone: 'slate' };
                return (
                  <li key={`${r.tenantId}-${r.kind}-${r.message}`}>
                    <Link to={kindLink(r)} className="group flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50">
                      <IconTile icon={k.icon} tone={k.tone} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900">{r.tenantCode}</span>
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{k.label}</span>
                        </div>
                        <div className="truncate text-sm text-slate-500">{r.message}</div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-600" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card icon={HeartPulse} title="Health" subtitle="Last health check per client">
            <Distribution entries={healthEntries} total={healthEntries.reduce((n, [, v]) => n + v, 0)} />
          </Card>
          <Card icon={Building2} title="Status" subtitle="Lifecycle of every client">
            <Distribution entries={statusEntries} total={statusEntries.reduce((n, [, v]) => n + v, 0)} />
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card icon={GitBranch} title="Deployed builds" subtitle="Backend build each client reports">
          <VersionList map={d.builds} format={(v) => v} emptyText="No health reports with build information yet." />
        </Card>
        <Card icon={Database} title="Database migration versions" subtitle="Highest Flyway version per client">
          <VersionList map={d.migrationVersions} format={(v) => `V${v}`} emptyText="No migration versions reported yet." />
        </Card>
      </div>

      <Card
        icon={ScrollText}
        title="Recent activity"
        subtitle="Latest platform actions from the audit log"
        actions={<Link to="/audit" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900">Full audit log <ArrowRight className="h-3 w-3" /></Link>}
      >
        {(d.recentActivity || []).length === 0 ? <EmptyState title="No activity yet" /> : (
          <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[17px] before:top-2 before:w-px before:bg-slate-200">
            {d.recentActivity.map((r, i) => (
              <li key={r.id ?? i} className="relative flex gap-3">
                <span className="relative z-10 rounded-lg ring-4 ring-white"><Avatar name={r.actorEmail || 'system'} size="md" /></span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-sm font-medium text-slate-800">{r.actorEmail || 'system'}</span>
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">{r.action}</span>
                    <span className="ml-auto whitespace-nowrap text-xs text-slate-400" title={fmtDate(r.occurredAt)}>{timeAgo(r.occurredAt)}</span>
                  </div>
                  {r.detail && <div className="mt-0.5 break-words text-sm text-slate-500">{r.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
