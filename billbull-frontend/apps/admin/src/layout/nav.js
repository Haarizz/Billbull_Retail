import {
  Activity, BookOpen, Building2, Bug, Database, HardDrive, Layers, LayoutDashboard, LifeBuoy, Megaphone,
  ScrollText, UserCog, Users,
} from 'lucide-react';

/** One source for the sidebar, the top bar's page title and the command palette. */
export const NAV_GROUPS = [
  {
    label: 'Monitor',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, hint: 'Every client at a glance' },
      { to: '/live', label: 'Live clients', icon: Activity, hint: 'Who is signed in right now' },
      { to: '/errors', label: 'Error logs', icon: Bug, hint: 'Faults from every client' },
    ],
  },
  {
    label: 'Clients',
    items: [
      { to: '/tenants', label: 'Clients', icon: Building2, hint: 'The client registry' },
      { to: '/database', label: 'Database console', icon: Database, role: 'OPERATOR', hint: 'Inspect and query a client database' },
      { to: '/backups', label: 'Backups', icon: HardDrive, hint: 'Nightly backup reports' },
      { to: '/support', label: 'Support access', icon: LifeBuoy, hint: 'Time-boxed support sign-ins' },
    ],
  },
  {
    label: 'Engage',
    items: [
      { to: '/announcements', label: 'Announcements', icon: Megaphone, hint: 'Messages shown to client users' },
    ],
  },
  {
    label: 'Platform',
    items: [
      { to: '/plans', label: 'Plans', icon: Layers, hint: 'Plans and module entitlements' },
      { to: '/audit', label: 'Audit log', icon: ScrollText, hint: 'Hash-chained record of every action' },
      { to: '/users', label: 'Platform users', icon: Users, role: 'OWNER', hint: 'Staff accounts and roles' },
    ],
  },
];

/** Pages reachable from the palette but not listed in the sidebar. */
export const EXTRA_PAGES = [
  { to: '/errors/guide', label: 'Error guide', icon: BookOpen, hint: 'What each error category means' },
  { to: '/account', label: 'My account', icon: UserCog, hint: 'Password, two-step sign-in, sessions' },
];

export const visibleNav = (user, hasRole) => NAV_GROUPS
  .map((g) => ({ ...g, items: g.items.filter((n) => !n.role || hasRole(user, n.role)) }))
  .filter((g) => g.items.length > 0);

/** The nav item whose route best matches `pathname` (longest prefix wins). */
export const activeItem = (pathname) => {
  const all = [...NAV_GROUPS.flatMap((g) => g.items), ...EXTRA_PAGES];
  return all
    .filter((n) => (n.to === '/' ? pathname === '/' : pathname === n.to || pathname.startsWith(`${n.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0] || null;
};

/** Case-insensitive match of every query word against any of the given fields. */
export const fuzzyMatch = (query, ...fields) => {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
};
