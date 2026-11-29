import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Bell, ChevronsLeft, ChevronsRight, LogOut, Menu, Search, UserCog, X } from 'lucide-react';
import { platformApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { hasRole } from '../auth/roles';
import { Avatar, Badge, cx } from '../ui/kit';
import CommandPalette from './CommandPalette';
import { activeItem, visibleNav } from './nav';

const COLLAPSE_KEY = 'bb.admin.sidebarCollapsed';
const readCollapsed = () => {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
};

/** Polls the dashboard's "needs attention" count once a minute while the tab is visible. */
function useAttentionCount() {
  const [count, setCount] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      platformApi.dashboard().then((d) => alive && setCount((d?.attention || []).length)).catch(() => {});
    };
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return count;
}

function Brand({ collapsed, onNavigate }) {
  return (
    <Link to="/" onClick={onNavigate} className="flex items-center gap-2.5 px-4 py-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#F8D56B] to-[#F0B90B] text-sm font-extrabold text-slate-900 shadow-lg shadow-amber-500/20">BB</span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block text-sm font-semibold leading-tight text-white">BillBull Platform</span>
          <span className="block text-[11px] text-slate-400">Control Center</span>
        </span>
      )}
    </Link>
  );
}

function SideNav({ collapsed, attention, onNavigate }) {
  const { user } = useAuth();
  return (
    <nav className="bb-dark-scroll flex-1 overflow-y-auto px-3 pb-4">
      {visibleNav(user, hasRole).map((g) => (
        <div key={g.label} className="mt-4 first:mt-1">
          {!collapsed
            ? <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">{g.label}</div>
            : <div className="mx-3 mb-2 border-t border-slate-800" />}
          <div className="space-y-0.5">
            {g.items.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                onClick={onNavigate}
                title={collapsed ? `${n.label}: ${n.hint}` : n.hint}
                className={({ isActive }) => cx(
                  'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                  collapsed && 'justify-center px-0',
                  isActive ? 'bg-white/[0.08] font-medium text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100',
                )}
              >
                {({ isActive }) => (
                  <>
                    {isActive && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#F5C742]" aria-hidden="true" />}
                    <n.icon className={cx('h-[18px] w-[18px] shrink-0', isActive ? 'text-[#F5C742]' : 'text-slate-500 group-hover:text-slate-300')} aria-hidden="true" />
                    {!collapsed && <span className="truncate">{n.label}</span>}
                    {n.to === '/' && attention > 0 && (
                      <span className={cx('rounded-full bg-red-500 text-[10px] font-semibold tabular-nums text-white', collapsed ? 'absolute right-1.5 top-1 h-2 w-2' : 'ml-auto px-1.5 py-px')}>
                        {!collapsed && attention}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

function UserCard({ collapsed, onNavigate }) {
  const { user, signOut } = useAuth();
  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-2 border-t border-slate-800 py-3">
        <Link to="/account" onClick={onNavigate} title={user?.email}><Avatar name={user?.email} size="sm" /></Link>
        <button type="button" onClick={signOut} title="Sign out" className="rounded-md p-1.5 text-slate-500 hover:bg-white/5 hover:text-white"><LogOut className="h-4 w-4" /></button>
      </div>
    );
  }
  return (
    <div className="border-t border-slate-800 p-3">
      <div className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] p-2.5">
        <Avatar name={user?.email} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-slate-200" title={user?.email}>{user?.email}</div>
          <div className="text-[10px] uppercase tracking-wider text-slate-500">{user?.role}</div>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <Link to="/account" onClick={onNavigate} className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-400 hover:bg-white/5 hover:text-white"><UserCog className="h-3.5 w-3.5" />Account</Link>
        <button type="button" onClick={signOut} className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-400 hover:bg-white/5 hover:text-white"><LogOut className="h-3.5 w-3.5" />Sign out</button>
      </div>
    </div>
  );
}

export default function Shell({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const attention = useAttentionCount();
  const current = activeItem(location.pathname);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try { localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1'); } catch { /* per-viewer convenience only */ }
      return !c;
    });
  };

  const onKey = useCallback((e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); }
    else if (e.key === '/' && !typing) { e.preventDefault(); setPalette(true); }
  }, []);
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  return (
    <div className="min-h-screen md:flex">
      {/* Desktop sidebar */}
      <aside className={cx('sticky top-0 hidden h-screen shrink-0 flex-col bg-[#0b1220] text-slate-200 transition-[width] duration-200 md:flex', collapsed ? 'w-[72px]' : 'w-64')}>
        <Brand collapsed={collapsed} />
        <SideNav collapsed={collapsed} attention={attention} />
        <button
          type="button"
          onClick={toggleCollapsed}
          className={cx('mx-3 mb-2 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-white/5 hover:text-slate-200', collapsed && 'justify-center px-0')}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
        <UserCard collapsed={collapsed} />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="bb-fade absolute inset-0 bg-slate-900/60" onClick={() => setMobileOpen(false)} />
          <aside className="bb-slide relative flex h-full w-72 max-w-[85vw] flex-col bg-[#0b1220] text-slate-200 shadow-2xl">
            <div className="flex items-center justify-between pr-3">
              <Brand onNavigate={() => setMobileOpen(false)} />
              <button type="button" onClick={() => setMobileOpen(false)} className="rounded-md p-1.5 text-slate-400 hover:bg-white/5" aria-label="Close menu"><X className="h-5 w-5" /></button>
            </div>
            <SideNav attention={attention} onNavigate={() => setMobileOpen(false)} />
            <UserCard onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200/70 bg-[#f6f7f9]/85 px-4 backdrop-blur-md md:px-8">
          <button type="button" onClick={() => setMobileOpen(true)} className="-ml-1 rounded-md p-1.5 text-slate-600 hover:bg-slate-200/60 md:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="hidden text-slate-400 sm:inline">Control Center</span>
            {current && <><span className="hidden text-slate-300 sm:inline">/</span><span className="truncate font-medium text-slate-700">{current.label}</span></>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPalette(true)}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-400 shadow-sm transition hover:border-slate-300 hover:text-slate-600"
              aria-label="Search clients and pages"
            >
              <Search className="h-4 w-4" />
              <span className="hidden w-48 text-left lg:inline">Search clients, pages…</span>
              <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-1.5 text-[10px] font-medium text-slate-500 sm:inline">Ctrl K</kbd>
            </button>
            <Link
              to="/"
              title={attention ? `${attention} item(s) need attention` : 'Nothing needs attention'}
              className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-500 shadow-sm transition hover:border-slate-300 hover:text-slate-800"
            >
              <Bell className="h-4 w-4" />
              {attention > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-red-500 px-1 text-center text-[10px] font-semibold leading-[18px] text-white ring-2 ring-[#f6f7f9]">{attention}</span>}
            </Link>
            <span className="hidden sm:inline"><Badge value={user?.role} /></span>
          </div>
        </header>
        <main key={location.pathname.split('/').slice(0, 3).join('/')} className="bb-rise mx-auto w-full max-w-[1500px] min-w-0 flex-1 p-4 md:p-8">{children}</main>
      </div>

      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </div>
  );
}
