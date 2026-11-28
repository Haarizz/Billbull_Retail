import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, CornerDownLeft, Plus, Search } from 'lucide-react';
import { platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Avatar, Badge, cx } from '../ui/kit';
import { EXTRA_PAGES, fuzzyMatch, visibleNav } from './nav';

/** Ctrl/⌘ + K: jump to any page, client or client tab from anywhere. */
export default function CommandPalette({ onClose }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [tenants, setTenants] = useState(null);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef(null);

  // Mounted only while open, so every opening starts with an empty query and a fresh client list.
  useEffect(() => {
    let alive = true;
    platformApi.tenants(true).then((t) => alive && setTenants(t || [])).catch(() => alive && setTenants([]));
    return () => { alive = false; };
  }, []);

  const items = useMemo(() => {
    const pages = [...visibleNav(user, hasRole).flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))), ...EXTRA_PAGES.map((i) => ({ ...i, group: 'More' }))]
      .filter((p) => fuzzyMatch(query, p.label, p.hint, p.group))
      .map((p) => ({ key: `p${p.to}`, kind: 'page', label: p.label, hint: p.hint, icon: p.icon, to: p.to }));
    const actions = hasRole(user, 'OPERATOR') && fuzzyMatch(query, 'new client create add onboard')
      ? [{ key: 'a-new', kind: 'action', label: 'New client', hint: 'Register and onboard a client', icon: Plus, to: '/tenants/new' }]
      : [];
    const clients = (tenants || [])
      .filter((t) => fuzzyMatch(query, t.name, t.code, t.appUrl, t.serverLabel, t.planName))
      .slice(0, query ? 8 : 5)
      .map((t) => ({ key: `t${t.id}`, kind: 'client', label: t.name, hint: t.code, tenant: t, to: `/tenants/${t.id}` }));
    return [...clients, ...pages, ...actions];
  }, [query, tenants, user]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const go = (item) => {
    if (!item) return;
    onClose();
    navigate(item.to);
  };

  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(items.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[cursor]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  let lastKind = null;
  const KIND_LABEL = { client: 'Clients', page: 'Pages', action: 'Actions' };

  return (
    <div className="bb-fade fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/50 p-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label="Search">
      <div className="bb-pop w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4">
          <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
            onKeyDown={onKey}
            placeholder="Search clients and pages…"
            aria-label="Search clients and pages"
            className="h-14 w-full bg-transparent text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 sm:block">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-2">
          {items.length === 0 && <div className="px-3 py-10 text-center text-sm text-slate-400">{tenants === null ? 'Loading clients…' : `Nothing matches “${query}”.`}</div>}
          {items.map((item, idx) => {
            const header = item.kind !== lastKind ? KIND_LABEL[item.kind] : null;
            lastKind = item.kind;
            const Icon = item.icon || Building2;
            return (
              <div key={item.key}>
                {header && <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400 first:pt-1">{header}</div>}
                <button
                  type="button"
                  data-idx={idx}
                  onMouseMove={() => setCursor(idx)}
                  onClick={() => go(item)}
                  className={cx('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left', idx === cursor ? 'bg-amber-50 text-slate-900' : 'text-slate-700')}
                >
                  {item.kind === 'client'
                    ? <Avatar name={item.label} seed={item.tenant.code} size="sm" />
                    : <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-slate-500"><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                    <span className={cx('block truncate text-xs text-slate-500', item.kind === 'client' && 'font-mono')}>{item.hint}</span>
                  </span>
                  {item.kind === 'client' && <Badge value={item.tenant.status} />}
                  {idx === cursor && <CornerDownLeft className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
          <span><kbd className="font-sans">↑↓</kbd> move</span>
          <span><kbd className="font-sans">↵</kbd> open</span>
          <span className="ml-auto">Tip: press <kbd className="rounded border border-slate-200 bg-white px-1">Ctrl K</kbd> anywhere</span>
        </div>
      </div>
    </div>
  );
}
