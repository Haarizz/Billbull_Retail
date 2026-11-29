import { Link, useNavigate } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, Building2, Bug, CheckCircle2, Database, HardDrive, HeartPulse,
  LayoutDashboard, LifeBuoy, MemoryStick, Megaphone, Plus, Receipt, RefreshCw,
} from 'lucide-react';
import { platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Alert, Badge, Button, Card, Disclosure, EmptyState, IconTile, PageHeader, Spinner, Stat, cx, statusTone } from '../ui/kit';
import { fmtDate, timeAgo } from '../ui/format';
import { adviceFor, humanAction } from '../ui/plain';
import { useLoad } from '../ui/useLoad';
import { DEFAULT_FILTERS, filtersToParams } from './errors/errorLogic';

const KIND = {
  HEALTH: { icon: HeartPulse, tone: 'red' },
  SYNC: { icon: RefreshCw, tone: 'amber' },
  MIGRATION: { icon: Database, tone: 'violet' },
  MEMORY: { icon: MemoryStick, tone: 'amber' },
  DISK: { icon: HardDrive, tone: 'amber' },
  BACKUP: { icon: HardDrive, tone: 'sky' },
  ERRORS: { icon: Bug, tone: 'red' },
};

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
              {i === 0 ? (entries.length > 1 ? 'Most clients' : 'All clients') : 'Different'}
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

function Shortcut({ to, icon, label, help }) {
  return (
    <li>
      <Link to={to} className="group flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50">
        <IconTile icon={icon} tone="amber" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-slate-900">{label}</span>
          <span className="block text-xs text-slate-500">{help}</span>
        </span>
        <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-slate-600" />
      </Link>
    </li>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => platformApi.dashboard(), []);
  // Side figures: each fails quietly, the page itself must still render.
  const live = useLoad(() => platformApi.liveClients(false).catch(() => null), []);
  const errs = useLoad(() => platformApi.errors({ ...filtersToParams(DEFAULT_FILTERS), size: 1 }).catch(() => null), []);

  if (loading && !data) return <Spinner />;
  const d = data || {};
  const operator = hasRole(user, 'OPERATOR');
  const healthEntries = Object.entries(d.byHealth || {}).sort((a, b) => b[1] - a[1]);
  const statusEntries = Object.entries(d.byStatus || {}).sort((a, b) => b[1] - a[1]);
  const restricted = (d.byStatus?.SUSPENDED ?? 0) + (d.byStatus?.READ_ONLY ?? 0);
  const attention = d.attention || [];
  const lt = live.data?.totals;
  const es = errs.data?.summary;
  const refreshAll = () => { reload(); live.reload(); errs.reload(); };
  const clientsHint = [
    `${d.byStatus?.ACTIVE ?? 0} active`,
    `${d.byStatus?.ONBOARDING ?? 0} being set up`,
    restricted ? `${restricted} restricted` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        eyebrow={`${greeting()}, ${(user?.email || '').split('@')[0]} · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`}
        title="Home"
        subtitle={attention.length
          ? `${attention.length} thing${attention.length === 1 ? ' needs' : 's need'} your attention.`
          : 'Everything is running normally.'}
        actions={(
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={refreshAll} disabled={loading}>Refresh</Button>
            {operator && <Button variant="accent" icon={Plus} onClick={() => navigate('/tenants/new')}>New client</Button>}
          </>
        )}
      />
      <Alert>{error}</Alert>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat icon={Building2} label="Clients" value={d.tenantCount ?? 0} hint={clientsHint} to="/tenants" />
        <Stat icon={Activity} label="Clients online now" value={lt ? `${lt.clientsOnline ?? 0} / ${lt.clients ?? 0}` : '—'} tone={lt?.clientsOnline ? 'green' : undefined}
          hint={lt ? `${lt.peopleOnline ?? 0} people · ${lt.devicesOnline ?? 0} devices · ${lt.terminalsOnline ?? 0}/${lt.terminalsTotal ?? 0} tills` : 'Not available right now'} to="/live" />
        <Stat icon={Receipt} label="Invoices today" value={lt ? lt.invoicesToday ?? 0 : '—'} hint="Across all clients" to="/live" />
        <Stat icon={Bug} label="Open errors" value={es ? es.openFaults ?? 0 : '—'} tone={es ? (es.openCritical ? 'red' : es.openFaults ? 'amber' : 'green') : undefined}
          hint={es ? `${es.openCritical ?? 0} critical · ${es.clientsAffected24h ?? 0} client(s) affected today · ${es.faultEvents24h ?? 0} times in 24 h` : 'Not available right now'} to="/errors" />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" icon={AlertTriangle} title="Needs your attention" subtitle="Click an item to fix it" flush>
          {attention.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="All clear">Nothing needs attention right now.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {attention.map((r) => {
                const k = KIND[r.kind] || { icon: AlertTriangle, tone: 'slate' };
                const a = adviceFor(r);
                return (
                  <li key={`${r.tenantId}-${r.kind}-${r.message}`}>
                    <Link to={a.to} className="group flex items-start gap-3 px-5 py-3.5 transition hover:bg-slate-50">
                      <IconTile icon={k.icon} tone={k.tone} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900">{a.title} <span className="font-normal text-slate-500">· {r.tenantCode}</span></div>
                        <div className="break-words text-sm text-slate-600">{a.detail}</div>
                        <div className="mt-0.5 text-xs text-slate-500">What to do: {a.next}</div>
                      </div>
                      <ArrowRight className="mt-2.5 h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-600" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="I want to…" flush>
          <ul className="divide-y divide-slate-100">
            {operator && <Shortcut to="/tenants/new" icon={Plus} label="Add a new client" help="Register a business and get its setup files" />}
            <Shortcut to="/tenants" icon={Building2} label="Change a client's plan or status" help="Open the client, then Plan & status" />
            <Shortcut to="/support" icon={LifeBuoy} label="Help a client" help="Start a temporary support sign-in" />
            <Shortcut to="/announcements" icon={Megaphone} label="Tell clients something" help="Send an announcement" />
            <Shortcut to="/backups" icon={HardDrive} label="Check backups" help="See who is and isn't backed up" />
          </ul>
        </Card>
      </div>

      <Card
        title="Recent activity"
        actions={<Link to="/audit" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900">See all <ArrowRight className="h-3 w-3" /></Link>}
      >
        {(d.recentActivity || []).length === 0 ? <EmptyState title="No activity yet" /> : (
          <ul className="divide-y divide-slate-100">
            {d.recentActivity.slice(0, 6).map((r, i) => (
              <li key={r.id ?? i} className="flex flex-wrap items-baseline gap-x-2 py-2 text-sm first:pt-0 last:pb-0">
                <span className="font-medium text-slate-800" title={r.action}>{humanAction(r.action)}</span>
                <span className="min-w-0 break-words text-slate-500">{r.detail}</span>
                <span className="ml-auto whitespace-nowrap text-xs text-slate-400" title={fmtDate(r.occurredAt)}>{r.actorEmail || 'system'} · {timeAgo(r.occurredAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Disclosure title="Technical details" hint="health, status, software and database versions">
        <div className="grid gap-4 md:grid-cols-2">
          <Card icon={HeartPulse} title="Health" subtitle="Last health check per client">
            <Distribution entries={healthEntries} total={healthEntries.reduce((n, [, v]) => n + v, 0)} />
          </Card>
          <Card icon={Building2} title="Status" subtitle="Where each client is in its lifecycle">
            <Distribution entries={statusEntries} total={statusEntries.reduce((n, [, v]) => n + v, 0)} />
          </Card>
          <Card title="Software versions" subtitle="Backend build each client reports">
            <VersionList map={d.builds} format={(v) => v} emptyText="No health reports with build information yet." />
          </Card>
          <Card icon={Database} title="Database versions" subtitle="Highest migration per client">
            <VersionList map={d.migrationVersions} format={(v) => `V${v}`} emptyText="No migration versions reported yet." />
          </Card>
        </div>
      </Disclosure>
    </div>
  );
}
