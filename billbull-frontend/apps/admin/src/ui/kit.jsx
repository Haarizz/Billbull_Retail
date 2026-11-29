import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Copy, Inbox, X } from 'lucide-react';

export const cx = (...c) => c.filter(Boolean).join(' ');

export function Button({ variant = 'primary', size = 'md', className, icon: Icon, children, ...props }) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-1';
  const sizes = { sm: 'px-2.5 py-1 text-xs', md: 'px-3.5 py-2 text-sm' };
  const variants = {
    primary: 'bg-slate-900 text-white shadow-sm hover:bg-slate-800',
    accent: 'bg-[#F5C742] text-slate-900 shadow-sm hover:bg-[#f0bb22]',
    secondary: 'border border-slate-200 bg-white text-slate-700 shadow-sm hover:border-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700',
    ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  };
  return (
    <button type="button" className={cx(base, sizes[size], variants[variant], className)} {...props}>
      {Icon && <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A square tinted tile holding an icon — the visual anchor of headers, stats and list rows. */
const TILE_TONES = {
  dark: 'bg-slate-900 text-white shadow-sm shadow-slate-900/20',
  amber: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200/70',
  green: 'bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-200/70',
  red: 'bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70',
  sky: 'bg-sky-50 text-sky-600 ring-1 ring-inset ring-sky-200/70',
  violet: 'bg-violet-50 text-violet-600 ring-1 ring-inset ring-violet-200/70',
  slate: 'bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-200/70',
};

export function IconTile({ icon: Icon, tone = 'slate', size = 'md', className }) {
  if (!Icon) return null;
  const sizes = { sm: 'h-7 w-7 rounded-md', md: 'h-9 w-9 rounded-lg', lg: 'h-12 w-12 rounded-xl' };
  const icons = { sm: 'h-3.5 w-3.5', md: 'h-[18px] w-[18px]', lg: 'h-6 w-6' };
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center', sizes[size], TILE_TONES[tone] || TILE_TONES.slate, className)}>
      <Icon className={icons[size]} aria-hidden="true" />
    </span>
  );
}

export function Card({ title, subtitle, icon, actions, children, className, flush }) {
  return (
    <section className={cx('overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon && <IconTile icon={icon} size="sm" />}
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
              {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

const GREEN = 'bg-emerald-50 text-emerald-700 ring-emerald-200';
const AMBER = 'bg-amber-50 text-amber-800 ring-amber-200';
const RED = 'bg-red-50 text-red-700 ring-red-200';
const GREY = 'bg-slate-100 text-slate-600 ring-slate-200';

const STATUS_STYLES = {
  ACTIVE: GREEN, UP: GREEN, OK: GREEN, SUCCESS: GREEN,
  ONBOARDING: 'bg-sky-50 text-sky-700 ring-sky-200',
  READ_ONLY: AMBER, DEGRADED: AMBER, STALE: AMBER,
  NOT_CONFIGURED: GREY, AGENT_OFF: GREY, NEVER: GREY, UNKNOWN: GREY,
  ARCHIVED: 'bg-slate-100 text-slate-500 ring-slate-200',
  SUSPENDED: RED, DOWN: RED, UNREACHABLE: RED, AUTH_FAILED: RED, ERROR: RED, FAILED: RED,
  OWNER: 'bg-violet-50 text-violet-700 ring-violet-200',
  OPERATOR: 'bg-sky-50 text-sky-700 ring-sky-200',
  VIEWER: GREY,
};

const DOT_STYLES = {
  [GREEN]: 'bg-emerald-500', [AMBER]: 'bg-amber-500', [RED]: 'bg-red-500', [GREY]: 'bg-slate-400',
  'bg-sky-50 text-sky-700 ring-sky-200': 'bg-sky-500',
  'bg-slate-100 text-slate-500 ring-slate-200': 'bg-slate-300',
};

/** Tone of a status value, for callers that colour something else (a dot, a bar) the same way. */
export const statusTone = (value) => {
  const s = STATUS_STYLES[value || 'UNKNOWN'] || GREY;
  if (s === GREEN) return 'green';
  if (s === AMBER) return 'amber';
  if (s === RED) return 'red';
  return 'slate';
};

export function Badge({ value, label, dot = true }) {
  const key = value || 'UNKNOWN';
  const style = STATUS_STYLES[key] || STATUS_STYLES.UNKNOWN;
  const isRole = key === 'OWNER' || key === 'OPERATOR' || key === 'VIEWER';
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', style)}>
      {dot && !isRole && <span className={cx('h-1.5 w-1.5 rounded-full', DOT_STYLES[style] || 'bg-slate-400')} aria-hidden="true" />}
      {label || key.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
    </span>
  );
}

/** A section that stays closed until asked for: details most visits don't need. */
export function Disclosure({ title, hint, children, className, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 rounded-lg py-1.5 text-left text-sm font-medium text-slate-600 hover:text-slate-900">
        <ChevronRight className={cx('h-4 w-4 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden="true" />
        {title}
        {hint && <span className="font-normal text-slate-400">{hint}</span>}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className }) {
  return (
    <label className={cx('block text-sm', className)}>
      <span className="mb-1.5 block font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const inputCls = 'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm transition placeholder:text-slate-400 hover:border-slate-300 focus:border-amber-400 focus:outline-none focus:ring-4 focus:ring-amber-100 disabled:bg-slate-50 disabled:text-slate-500';

export const Input = ({ className, ...props }) => <input className={cx(inputCls, className)} {...props} />;
export const Textarea = ({ className, ...props }) => <textarea className={cx(inputCls, className)} rows={3} {...props} />;
export const Select = ({ children, className, ...props }) => <select className={cx(inputCls, className)} {...props}>{children}</select>;

export function Alert({ kind = 'error', children }) {
  if (!children) return null;
  const styles = {
    error: 'border-red-200 bg-red-50 text-red-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  };
  const bars = { error: 'bg-red-500', info: 'bg-sky-500', warn: 'bg-amber-500', success: 'bg-emerald-500' };
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cx('relative overflow-hidden rounded-xl border py-2.5 pl-4 pr-3 text-sm', styles[kind])}>
      <span className={cx('absolute inset-y-0 left-0 w-1', bars[kind])} aria-hidden="true" />
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide, xwide }) {
  useEffect(() => {
    if (!onClose) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="bb-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={title}>
      <div className={cx('bb-pop max-h-[90vh] w-full overflow-auto rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/5', xwide ? 'max-w-5xl' : wide ? 'max-w-3xl' : 'max-w-lg')}>
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white/95 px-5 py-3.5 backdrop-blur">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          )}
        </header>
        <div className="space-y-4 px-5 py-4">{children}</div>
        {footer && <footer className={cx('flex justify-end gap-2 border-t border-slate-100 px-5 py-3', xwide ? 'sticky bottom-0 z-10 bg-slate-50' : 'bg-slate-50/60')}>{footer}</footer>}
      </div>
    </div>
  );
}

export function CopyBlock({ text, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="relative">
      <pre className="max-h-96 overflow-auto rounded-xl bg-slate-900 p-4 pr-24 text-xs leading-relaxed text-slate-100 whitespace-pre-wrap break-all">{text}</pre>
      <Button size="sm" variant="secondary" className="absolute right-2 top-2" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : label}</Button>
    </div>
  );
}

/** Shows a secret exactly once, with the warning that it can't be shown again. */
export function SecretOnce({ title, secret, children, onClose }) {
  return (
    <Modal title={title} onClose={onClose} footer={<Button onClick={onClose}>I have stored it</Button>}>
      <Alert kind="warn">This is shown <b>once</b>. Copy it now — it can&apos;t be displayed again. Rotate it if it is lost.</Alert>
      <CopyBlock text={secret} />
      {children}
    </Modal>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      {title && <div className="text-sm font-medium text-slate-700">{title}</div>}
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Table({ columns, rows, empty = 'Nothing here yet.', rowKey = (r) => r.id, onRowClick }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wider text-slate-500">
            {columns.map((c) => <th key={c.key} className={cx('bg-slate-50/70 px-3 py-2.5 font-semibold first:rounded-tl-lg last:rounded-tr-lg', c.className)}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={columns.length}><EmptyState title={empty} /></td></tr>
          )}
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              className={cx('border-b border-slate-100 transition-colors last:border-0', onRowClick ? 'cursor-pointer hover:bg-amber-50/50' : 'hover:bg-slate-50/60')}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
            >
              {columns.map((c) => <td key={c.key} className={cx('px-3 py-2.5 align-top', c.className)}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STAT_TONES = {
  red: { value: 'text-red-600', tile: 'red' },
  amber: { value: 'text-amber-600', tile: 'amber' },
  green: { value: 'text-emerald-600', tile: 'green' },
};

/** A KPI tile: label, big number, optional hint line, icon chip and link. */
export function Stat({ label, value, tone, icon, hint, to, children }) {
  const t = STAT_TONES[tone] || {};
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
        {icon && <IconTile icon={icon} tone={t.tile || 'slate'} size="sm" />}
      </div>
      <div className={cx('mt-2 text-[28px] font-semibold leading-none tabular-nums tracking-tight text-slate-900', t.value)}>{value}</div>
      {hint && <div className="mt-2 text-xs text-slate-500">{hint}</div>}
      {children}
    </>
  );
  const cls = 'block rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]';
  return to
    ? <Link to={to} className={cx(cls, 'transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md')}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

export function PageHeader({ title, subtitle, actions, icon, eyebrow }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3.5">
        {icon && <IconTile icon={icon} tone="dark" size="lg" />}
        <div className="min-w-0">
          {eyebrow && <div className="mb-0.5 text-xs font-medium text-slate-500">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <p className="mt-1 max-w-2xl text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Segmented control: [{ key, label, count? }]. */
export function Segmented({ options, value, onChange, size = 'sm' }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={value === o.key}
          aria-label={o.ariaLabel}
          title={o.ariaLabel}
          onClick={() => onChange(o.key)}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-md font-medium transition',
            size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
            value === o.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800',
          )}
        >
          {o.icon && <o.icon className="h-3.5 w-3.5" aria-hidden="true" />}
          {o.label}
          {o.count != null && <span className={cx('rounded-full px-1.5 text-[10px] tabular-nums', value === o.key ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-600')}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

const AVATAR_TONES = ['bg-amber-100 text-amber-800', 'bg-sky-100 text-sky-800', 'bg-emerald-100 text-emerald-800', 'bg-violet-100 text-violet-800', 'bg-rose-100 text-rose-800', 'bg-teal-100 text-teal-800'];
export const avatarTone = (seed) => AVATAR_TONES[[...String(seed || '')].reduce((n, ch) => n + ch.charCodeAt(0), 0) % AVATAR_TONES.length];
export const initialsOf = (name) => {
  // An email's initials come from the part before the @ ("owner@x.app" → "OW", "jane.doe@…" → "JD").
  const parts = String(name || '?').trim().split('@')[0].split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[1][0] : parts[0]?.[1] || '')).toUpperCase();
};

export function Avatar({ name, seed, size = 'md' }) {
  const sizes = { sm: 'h-7 w-7 text-[10px] rounded-md', md: 'h-9 w-9 text-xs rounded-lg', lg: 'h-12 w-12 text-sm rounded-xl' };
  return <span className={cx('inline-flex shrink-0 items-center justify-center font-bold', sizes[size], avatarTone(seed || name))} aria-hidden="true">{initialsOf(name)}</span>;
}

export function Skeleton({ className }) {
  return <div className={cx('animate-pulse rounded-md bg-slate-200/70', className)} />;
}

export const Spinner = () => (
  <div className="space-y-4 py-2" role="status" aria-label="Loading">
    <div className="flex items-center gap-3"><Skeleton className="h-12 w-12 rounded-xl" /><div className="space-y-2"><Skeleton className="h-5 w-48" /><Skeleton className="h-3 w-72" /></div></div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
    <Skeleton className="h-56 rounded-2xl" />
    <span className="sr-only">Loading…</span>
  </div>
);
