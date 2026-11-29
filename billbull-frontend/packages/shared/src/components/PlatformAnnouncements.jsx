import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, Info, RefreshCw, Sparkles, Wrench } from "lucide-react";
import { getPendingAnnouncements, markAnnouncementSeen } from "../api/platformAnnouncementsApi";

// Announcements BillBull sends from admin.billbull.app (new features, updates, maintenance).
// Each pops up once per user: "Got it" records it on the server, so it never shows again on
// any device.
//
// variant="app" (Retail): checked after sign-in and every few minutes while the tab is visible,
// so a maintenance notice published mid-shift still reaches people who are already working.
//
// variant="till" (standalone POS): checked once, at sign-in, before the first sale, and never
// re-checked, so it can't pop up mid-sale. The button never takes focus and ignores keyboard
// activation: a barcode scanner types like a keyboard and ends each scan with Enter, which would
// otherwise dismiss the notice unread. Only a real click or tap closes it.

const RECHECK_MS = 5 * 60 * 1000;

// The admin composer's preview (apps/admin, which may not import this package) mirrors this look.
const KIND = {
  INFO: { label: "Information", Icon: Info, tile: "bg-sky-500", chip: "bg-sky-50 text-sky-700 ring-sky-200" },
  FEATURE: { label: "New feature", Icon: Sparkles, tile: "bg-violet-500", chip: "bg-violet-50 text-violet-700 ring-violet-200" },
  UPDATE: { label: "Update", Icon: RefreshCw, tile: "bg-blue-600", chip: "bg-blue-50 text-blue-700 ring-blue-200" },
  MAINTENANCE: { label: "Maintenance", Icon: Wrench, tile: "bg-amber-500", chip: "bg-amber-50 text-amber-800 ring-amber-200" },
  ALERT: { label: "Important", Icon: AlertTriangle, tile: "bg-red-600", chip: "bg-red-50 text-red-700 ring-red-200" },
};

const refNo = (id) => `ANN-${String(id).padStart(4, "0")}`;

const issuedOn = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

export const kindOf = (kind) => KIND[kind] || KIND.INFO;

/** Next queue after fetching: keep the order, never re-add ones dismissed in this tab. */
export const mergeQueue = (current, fetched, dismissed) => {
  const ids = new Set(current.map((a) => a.id));
  const fresh = (fetched || []).filter((a) => !ids.has(a.id) && !dismissed.has(a.id));
  return fresh.length ? [...current, ...fresh] : current;
};

export default function PlatformAnnouncements({ variant = "app" }) {
  const till = variant === "till";
  const [queue, setQueue] = useState([]);
  const [busy, setBusy] = useState(false);
  const dismissed = useRef(new Set());
  const buttonRef = useRef(null);

  const check = useCallback(async () => {
    try {
      const list = await getPendingAnnouncements();
      setQueue((q) => mergeQueue(q, Array.isArray(list) ? list : [], dismissed.current));
    } catch {
      // Older backend, offline till, network blip or a suspended account: announcements are optional.
    }
  }, []);

  useEffect(() => {
    check();
    if (till) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") check();
    }, RECHECK_MS);
    return () => clearInterval(timer);
  }, [check, till]);

  const current = queue[0];

  useEffect(() => {
    if (current && !till) buttonRef.current?.focus();
  }, [current, till]);

  if (!current) return null;

  const dismiss = async (event) => {
    // A keyboard-activated click has detail 0; on the till that is a scanner's Enter, not a person.
    if (till && event?.detail === 0) return;
    setBusy(true);
    dismissed.current.add(current.id);
    try {
      await markAnnouncementSeen(current.id);
    } catch {
      // Still close it for this tab; it may show again after the next sign-in.
    } finally {
      setQueue((q) => q.filter((a) => a.id !== current.id));
      setBusy(false);
    }
  };

  const k = kindOf(current.kind);
  const remaining = queue.length - 1;

  const facts = [
    ["Reference", refNo(current.id)],
    ["Issued", issuedOn(current.publishedAt)],
    ["For", current.audience === "ADMINS" ? "Owners & admins" : "Whole team"],
  ];

  return (
    <div
      className="fixed inset-0 z-[10001] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bb-announcement-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex shrink-0 items-center justify-between gap-3 bg-slate-900 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <span aria-hidden className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#F5C742] text-[11px] font-extrabold text-slate-900">
              BB
            </span>
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-200">BillBull notice</span>
          </div>
          {remaining > 0 && (
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-slate-200">
              {remaining} more after this
            </span>
          )}
        </div>
        <div className={`h-1 shrink-0 ${k.tile}`} />

        <div className="flex shrink-0 items-start gap-4 px-6 pb-4 pt-5">
          <span aria-hidden className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-white shadow-sm ${k.tile}`}>
            <k.Icon className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset ${k.chip}`}>
              {k.label}
            </span>
            <h2 id="bb-announcement-title" className="mt-1.5 break-words text-xl font-semibold leading-snug text-slate-900">
              {current.title}
            </h2>
          </div>
        </div>

        <dl className="grid shrink-0 grid-cols-3 divide-x divide-slate-200 border-y border-slate-200 bg-slate-50">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0 px-4 py-2 first:pl-6">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{label}</dt>
              <dd className="truncate text-xs font-medium tabular-nums text-slate-700">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="min-h-16 overflow-auto px-6 py-4">
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{current.message}</p>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <span className="text-xs text-slate-500">Shown once. Closing it marks it as read.</span>
          <button
            ref={buttonRef}
            type="button"
            onClick={dismiss}
            onMouseDown={till ? (e) => e.preventDefault() : undefined}
            disabled={busy}
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#F5C742] font-semibold text-slate-900 shadow-sm hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 disabled:opacity-60 ${till ? "h-12 px-7 text-base" : "px-5 py-2 text-sm"}`}
          >
            {remaining > 0 ? "Got it, next" : "Got it"}
            {remaining > 0
              ? <ArrowRight aria-hidden="true" className="h-4 w-4" />
              : <Check aria-hidden="true" className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
