import { useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import {
  Activity, ChevronLeft, Database, ExternalLink, HardDrive, HeartPulse, KeyRound, Layers, LayoutGrid, LifeBuoy,
  Bug, RefreshCw, ScrollText, Server, ToggleRight, UploadCloud,
} from 'lucide-react';
import { errorMessage, platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Alert, Avatar, Badge, Button, Spinner, cx } from '../ui/kit';
import { fmtDate, timeAgo } from '../ui/format';
import { useLoad } from '../ui/useLoad';
import OverviewTab from './tenant/OverviewTab';
import EntitlementsTab from './tenant/EntitlementsTab';
import StatusTab from './tenant/StatusTab';
import HealthTab from './tenant/HealthTab';
import TenantErrorsTab from './tenant/TenantErrorsTab';
import SupportTab from './tenant/SupportTab';
import ProvisioningTab from './tenant/ProvisioningTab';
import TenantAuditTab from './tenant/TenantAuditTab';
import TenantBackupsTab from './tenant/TenantBackupsTab';
import DatabaseTab from './tenant/database/DatabaseTab';

const TABS = [
  ['overview', 'Overview', LayoutGrid],
  ['plan', 'Plan & modules', Layers],
  ['status', 'Status', ToggleRight],
  ['health', 'Health', HeartPulse],
  ['errors', 'Errors', Bug],
  ['support', 'Support access', LifeBuoy],
  ['backups', 'Backups', HardDrive],
  ['database', 'Database', Database],
  ['provisioning', 'Provisioning', KeyRound],
  ['audit', 'Audit', ScrollText],
];

function Fact({ icon: Icon, label, children }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500"><Icon className="h-3 w-3" />{label}</div>
      <div className="mt-0.5 truncate text-sm font-medium text-slate-800">{children}</div>
    </div>
  );
}

export default function TenantDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: tenant, loading, error, reload, setData } = useLoad(() => platformApi.tenant(id), [id]);
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const [busy, setBusy] = useState('');

  const act = async (label, fn) => {
    setBusy(label);
    setNotice({ kind: '', text: '' });
    try {
      const r = await fn();
      if (r && r.id && r.code) setData(r);
      setNotice({ kind: 'success', text: r?.lastAction || `${label}: done` });
      if (!(r && r.id && r.code)) await reload();
    } catch (e) {
      setNotice({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy('');
    }
  };

  if (loading && !tenant) return <Spinner />;
  if (!tenant) return <Alert>{error || 'Client not found'}</Alert>;
  const operator = hasRole(user, 'OPERATOR');

  /** Child tabs report what happened through this; a returned tenant replaces the page's copy. */
  const onChange = (updated, text) => {
    if (updated && updated.id) setData(updated);
    setNotice({ kind: 'success', text: updated?.lastAction ? `${text} ${updated.lastAction}` : text });
  };
  const onError = (text) => setNotice({ kind: 'error', text });

  return (
    <div className="space-y-4">
      <Link to="/tenants" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ChevronLeft className="h-4 w-4" />All clients</Link>

      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="h-1.5 bg-gradient-to-r from-[#F8D56B] via-[#F5C742] to-amber-500" />
        <div className="flex flex-wrap items-start gap-4 p-5">
          <Avatar name={tenant.name} seed={tenant.code} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{tenant.name}</h1>
              <Badge value={tenant.status} />
              <Badge value={tenant.healthStatus || 'UNKNOWN'} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">{tenant.code}</span>
              {tenant.appUrl && (
                <a href={tenant.appUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-slate-900 hover:underline">
                  {tenant.appUrl.replace(/^https?:\/\//, '')}<ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
          {operator && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={Activity} disabled={!!busy} onClick={() => act('Health check', () => platformApi.checkHealth(id))}>
                {busy === 'Health check' ? 'Checking…' : 'Check health'}
              </Button>
              <Button variant="secondary" icon={UploadCloud} disabled={!!busy} onClick={() => act('Sync', () => platformApi.syncTenant(id))}>
                {busy === 'Sync' ? 'Pushing…' : 'Push state now'}
              </Button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 px-5 pb-4 md:grid-cols-4">
          <Fact icon={Layers} label="Plan">{tenant.planName || '—'}</Fact>
          <Fact icon={HeartPulse} label="Last health check"><span title={fmtDate(tenant.healthAt)}>{timeAgo(tenant.healthAt)}</span></Fact>
          <Fact icon={RefreshCw} label="Platform state">
            <span className={tenant.syncPending ? (tenant.lastSyncError ? 'text-red-600' : 'text-amber-700') : 'text-emerald-700'}>
              {tenant.syncPending ? (tenant.lastSyncError ? 'Sync failed' : 'Sync pending') : 'In sync'}
            </span>
          </Fact>
          <Fact icon={Server} label="Server">{tenant.serverLabel || '—'}</Fact>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-slate-100 px-3">
          {TABS.map(([path, label, Icon]) => (
            <NavLink
              key={path}
              to={`/tenants/${id}/${path}`}
              className={({ isActive }) => cx(
                'relative inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-3 text-sm transition-colors',
                isActive ? 'font-medium text-slate-900 after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#F5C742]' : 'text-slate-500 hover:text-slate-800',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
      </section>

      <Alert kind={notice.kind || 'info'}>{notice.text}</Alert>
      {tenant.lastSyncError && tenant.syncPending && <Alert kind="warn">Last sync failed: {tenant.lastSyncError}</Alert>}

      <Routes>
        <Route index element={<Navigate to="overview" replace />} />
        <Route path="overview" element={<OverviewTab tenant={tenant} onChange={onChange} onError={onError} />} />
        <Route path="plan" element={<EntitlementsTab tenant={tenant} onChange={onChange} onError={onError} />} />
        <Route path="status" element={<StatusTab tenant={tenant} onChange={onChange} onError={onError} />} />
        <Route path="health" element={<HealthTab tenant={tenant} onError={onError} />} />
        <Route path="errors" element={<TenantErrorsTab tenant={tenant} />} />
        <Route path="support" element={<SupportTab tenant={tenant} onError={onError} />} />
        <Route path="backups" element={<TenantBackupsTab tenant={tenant} />} />
        <Route path="database/*" element={<DatabaseTab tenant={tenant} />} />
        <Route path="provisioning" element={<ProvisioningTab tenant={tenant} onChange={onChange} onError={onError} />} />
        <Route path="audit" element={<TenantAuditTab tenant={tenant} />} />
        <Route path="*" element={<Navigate to="overview" replace />} />
      </Routes>
    </div>
  );
}
