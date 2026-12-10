// Pure helpers for the Live Clients page (kept out of the component so they can be unit-tested).

export const REFRESH_MS = 30_000;

export const APP_LABEL = {
  RETAIL: 'Retail web',
  POS: 'POS till',
  POS_DESKTOP: 'POS desktop app',
  OTHER: 'Other',
};

export const CONNECTION_LABEL = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  RUNNING: 'Running',
  DOWN: 'Down',
  NO_REPORT: 'No report',
  OUTDATED: 'Needs update',
  UNREACHABLE: 'Unreachable',
  AUTH_FAILED: 'Auth failed',
  AGENT_OFF: 'Agent off',
  NOT_CONFIGURED: 'Not connected',
  ERROR: 'Error',
};

/** Rows that need attention: down, silent or broken (not merely "nobody online"). */
export const isProblem = (row) => !['ONLINE', 'OFFLINE', 'RUNNING'].includes(row?.connection);

/** Known from the server's report only, so who is signed in is unknown (not zero). */
export const fromServer = (row) => row?.source === 'SERVER';

/** "Chrome on Windows", "Safari on iPhone", "BillBull POS app on Windows". */
export function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return { browser: 'Unknown', os: 'unknown device', mobile: false, label: 'Unknown device' };
  let os = 'unknown OS';
  if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua)) os = 'iPad';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'Mac';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  let browser = 'Browser';
  if (/Electron\//.test(ua)) browser = 'BillBull POS app';
  else if (/Edg(e|A|iOS)?\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser\//.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\/|FxiOS\//.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  else if (/^(curl|axios|PostmanRuntime|python|Java)/i.test(ua)) browser = 'API client';
  const mobile = /Mobile|iPhone|Android/.test(ua) && !/iPad/.test(ua);
  return { browser, os, mobile, label: `${browser} on ${os}` };
}

export const initials = (name) =>
  String(name || '?')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';

const deviceMatches = (d, q) =>
  [d.username, d.fullName, d.ip, d.branchName, ...(d.roles || [])].some((v) => String(v || '').toLowerCase().includes(q));

/** Client rows for a tab ('all' | 'online' | 'offline' | 'problems') and a search over clients and logins. */
export function filterClients(rows, { view = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return (rows || []).filter((r) => {
    if (view === 'online' && r.connection !== 'ONLINE') return false;
    if (view === 'offline' && r.connection === 'ONLINE') return false;
    if (view === 'problems' && !isProblem(r)) return false;
    if (view === 'selling' && !r.selling) return false;
    if (!q) return true;
    if (String(r.name || '').toLowerCase().includes(q) || String(r.code || '').toLowerCase().includes(q)) return true;
    return (r.devices || []).some((d) => deviceMatches(d, q));
  });
}

/** True when a search matched one of the client's logins (so the page opens that client). */
export const matchesDevice = (row, query) => {
  const q = query.trim().toLowerCase();
  return !!q && (row.devices || []).some((d) => deviceMatches(d, q));
};

export const SORTS = {
  active: { label: 'Most active', fn: (a, b) => b.devicesOnline - a.devicesOnline || cmpTime(b.lastActivityAt, a.lastActivityAt) || cmpName(a, b) },
  recent: { label: 'Last activity', fn: (a, b) => cmpTime(b.lastActivityAt, a.lastActivityAt) || cmpName(a, b) },
  name: { label: 'Name', fn: (a, b) => cmpName(a, b) },
  salesAmount: { label: 'Sales today', fn: (a, b) => (Number(b.salesPulse?.today?.amount ?? -1) - Number(a.salesPulse?.today?.amount ?? -1)) || ((b.sales?.invoicesToday ?? -1) - (a.sales?.invoicesToday ?? -1)) || cmpName(a, b) },
  sales: { label: 'Invoices today', fn: (a, b) => (b.sales?.invoicesToday ?? -1) - (a.sales?.invoicesToday ?? -1) || cmpName(a, b) },
};

export const sortClients = (rows, key = 'active') => [...(rows || [])].sort((SORTS[key] || SORTS.active).fn);

function cmpTime(a, b) {
  const ta = a ? new Date(a).getTime() : 0;
  const tb = b ? new Date(b).getTime() : 0;
  return ta - tb;
}

function cmpName(a, b) {
  return String(a.name || '').localeCompare(String(b.name || ''));
}

/** Devices for a client: online first, newest activity first; offline ones only when asked. */
export function orderDevices(devices, showEarlier) {
  const list = [...(devices || [])].sort((a, b) => Number(b.online) - Number(a.online) || cmpTime(b.lastSeenAt, a.lastSeenAt));
  return showEarlier ? list : list.filter((d) => d.online);
}

/** "Just now" under a minute, otherwise the shared timeAgo wording. */
export const sinceLabel = (iso, timeAgo, now = Date.now()) => {
  if (!iso) return '—';
  const s = (now - new Date(iso).getTime()) / 1000;
  return s < 60 ? 'Just now' : timeAgo(iso, now);
};

export const clockTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** SVG polyline points for a series of {devices}; flat at the bottom when empty. */
export function sparkPoints(series, width, height, pad = 2) {
  const values = (series || []).map((p) => Number(p.devices) || 0);
  if (values.length === 0) return '';
  if (values.length === 1) values.push(values[0]);
  const max = Math.max(1, ...values);
  const step = (width - pad * 2) / (values.length - 1);
  return values
    .map((v, i) => `${(pad + i * step).toFixed(1)},${(height - pad - (v / max) * (height - pad * 2)).toFixed(1)}`)
    .join(' ');
}

// ── Sales pulse ──────────────────────────────────────────────────────────────

/** A client counts as "selling now" when it rang up a sale in the last 15 minutes. */
export const SELLING_WINDOW_MIN = 15;

/** Today's sales block from the client's agent, or null when its build doesn't report sales yet. */
export const salesToday = (row) => row?.salesPulse?.today || null;

export const currencyOf = (row) => row?.salesPulse?.currency || 'AED';

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** "AED 12,340" (whole units) or "AED 12,340.50" with decimals: true. */
export function formatMoney(amount, currency = 'AED', { decimals = false, compact = false } = {}) {
  if (amount == null || amount === '') return '—';
  const n = num(amount);
  const opts = compact && Math.abs(n) >= 100_000
    ? { notation: 'compact', maximumFractionDigits: 1 }
    : { minimumFractionDigits: decimals ? 2 : 0, maximumFractionDigits: decimals ? 2 : 0 };
  return `${currency} ${new Intl.NumberFormat('en-US', opts).format(n)}`;
}

/** Per-currency totals as one line: "AED 12,340 · OMR 55". */
export function formatMoneyMap(map, opts) {
  const entries = Object.entries(map || {});
  if (entries.length === 0) return '—';
  return entries.map(([cur, v]) => formatMoney(v, cur, opts)).join(' · ');
}

/** Percentage change from before to now; null when there is nothing to compare against. */
export function changePct(now, before) {
  const a = num(now);
  const b = num(before);
  if (b === 0) return a === 0 ? 0 : null;
  return Math.round(((a - b) / b) * 100);
}

/** Today against yesterday up to the same time of day. */
export const vsYesterday = (row) => {
  const t = salesToday(row);
  if (!t || !row.salesPulse.yesterday) return null;
  return changePct(t.amount, row.salesPulse.yesterday.sameTimeAmount);
};

/** Fleet change vs yesterday at the same time, for the single-currency case only. */
export function fleetChange(totals) {
  const now = Object.entries(totals?.salesAmount || {});
  if (now.length !== 1) return null;
  const [cur, amount] = now[0];
  return changePct(amount, totals?.yesterdaySameTimeAmount?.[cur]);
}

/** Sums every client's hourly line into one fleet line (same currency assumed per hour bucket). */
export function fleetHourly(rows) {
  const out = Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: 0, amount: 0 }));
  (rows || []).forEach((r) => (r.salesPulse?.hourly || []).forEach((p) => {
    const slot = out[p.hour];
    if (!slot) return;
    slot.invoices += num(p.invoices);
    slot.amount += num(p.amount);
  }));
  return out;
}

/** Clients that sold anything today, biggest first. */
export const salesLeaders = (rows) => (rows || [])
  .filter((r) => num(salesToday(r)?.invoices) > 0)
  .sort((a, b) => num(salesToday(b).amount) - num(salesToday(a).amount) || cmpName(a, b));

/** Bar heights (0..1) for a series of {amount}. */
export const barScale = (series) => {
  const max = Math.max(0, ...(series || []).map((p) => num(p.amount)));
  return (series || []).map((p) => (max > 0 ? num(p.amount) / max : 0));
};

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One line per client, for the Export button. */
export function clientsCsv(rows) {
  const head = ['Client', 'Code', 'Status', 'Selling now', 'Devices online', 'People online', 'Active today', 'Tills online',
    'Tills total', 'Open sessions', 'Currency', 'Sales today', 'Invoices today', 'POS sales', 'Back-office sales',
    'Avg ticket', 'Returns today', 'Yesterday same time', 'Change %', 'Last sale', 'Last activity'];
  const lines = (rows || []).map((r) => {
    const t = salesToday(r);
    const p = r.salesPulse || {};
    return [r.name, r.code, CONNECTION_LABEL[r.connection] || r.connection, r.selling ? 'yes' : 'no',
      r.devicesOnline, r.peopleOnline, r.activeToday, r.pos?.terminalsOnline, r.pos?.terminalsTotal,
      (r.openPosSessions || []).length, t ? currencyOf(r) : '', t?.amount, t?.invoices ?? r.sales?.invoicesToday,
      t?.posAmount, t?.backOfficeAmount, t?.avgTicket, p.returns?.amount, p.yesterday?.sameTimeAmount,
      vsYesterday(r), t?.lastSaleAt, r.lastActivityAt].map(csvCell).join(',');
  });
  return [head.join(','), ...lines].join('\n');
}
