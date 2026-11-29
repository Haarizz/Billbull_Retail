import {
  Activity, BookOpen, Building2, Bug, Database, HardDrive, Layers, LayoutDashboard, LifeBuoy, Megaphone,
  ScrollText, UserCog, Users,
} from 'lucide-react';

/** One source for the sidebar, the top bar's page title and the command palette. */
export const NAV_GROUPS = [
  {
    label: 'Everyday',
    items: [
      { to: '/', label: 'Home', icon: LayoutDashboard, end: true, hint: 'What needs you today' },
      { to: '/tenants', label: 'Clients', icon: Building2, hint: 'Add and manage client businesses' },
      { to: '/live', label: "Who's online", icon: Activity, hint: 'Who is signed in right now' },
      { to: '/errors', label: 'Error logs', icon: Bug, hint: 'What broke, and what to do' },
      { to: '/announcements', label: 'Announcements', icon: Megaphone, hint: 'Send a message to client users' },
    ],
  },
  {
    label: 'Support tools',
    items: [
      { to: '/backups', label: 'Backups', icon: HardDrive, hint: 'Is every client backed up?' },
      { to: '/support', label: 'Support access', icon: LifeBuoy, hint: "Sign in to a client's system to help" },
      { to: '/database', label: 'Database console', icon: Database, role: 'OPERATOR', hint: "Advanced: look inside a client's database" },
    ],
  },
  {
    label: 'Settings',
    items: [
      { to: '/plans', label: 'Plans', icon: Layers, hint: 'What each subscription includes' },
      { to: '/users', label: 'Team', icon: Users, role: 'OWNER', hint: 'Who can sign in here' },
      { to: '/audit', label: 'Activity history', icon: ScrollText, hint: 'Who did what, and when (audit log)' },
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
