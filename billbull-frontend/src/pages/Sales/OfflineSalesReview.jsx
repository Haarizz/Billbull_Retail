import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { useBranch } from "@billbull/shared/context/BranchContext";
import {
  getOfflineReviewQueue,
  postReviewedOfflineSale,
  resolveReviewedOfflineSale,
} from "@billbull/shared/api/posOfflineApi";
import StoreHubsPanel from "./StoreHubsPanel";

const money = (minor) => `AED ${((minor || 0) / 100).toFixed(2)}`;
const when = (v) => (v ? new Date(v).toLocaleString() : "-");
const errorText = (e) => e?.response?.data?.message || e?.message || "Request failed";

const STATE_STYLE = {
  HELD: "bg-amber-50 text-amber-800 border-amber-200",
  BLOCKED: "bg-red-50 text-red-700 border-red-200",
  RECEIVED: "bg-sky-50 text-sky-700 border-sky-200",
};

const ACTIONS = {
  post: {
    title: "Post this sale",
    help: "Creates the invoice, payment, stock movement and journals through the normal checkout. Today's price, tax, session and stock rules still apply.",
    button: "Post sale",
  },
  resolve: {
    title: "Close without posting",
    help: "No invoice is created. Use this only when the sale was already dealt with another way, and say how.",
    button: "Close without posting",
  },
};

/** Offline POS sales the server holds but has not posted. Posting and closing are administrator-only. */
export default function OfflineSalesReview() {
  const { activeBranch } = useBranch();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState(null); // { action, row }
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows(await getOfflineReviewQueue());
    } catch (e) {
      setRows([]);
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, activeBranch?.id]);

  const open = (action, row) => {
    setDialog({ action, row });
    setReason("");
    setDialogError("");
    setNotice("");
  };

  const confirm = async () => {
    const { action, row } = dialog;
    setBusy(true);
    setDialogError("");
    try {
      if (action === "post") {
        const res = await postReviewedOfflineSale(row.recordId, reason.trim(), { branchId: row.branchId });
        setNotice(res.status === "POSTED"
          ? `${row.ref} posted as invoice ${res.invoiceNumber}.`
          : `${row.ref} was not posted (${res.code}): ${res.message || "see the reason in the list"}`);
      } else {
        await resolveReviewedOfflineSale(row.recordId, reason.trim(), { branchId: row.branchId });
        setNotice(`${row.ref} closed without posting.`);
      }
      setDialog(null);
      await load();
    } catch (e) {
      setDialogError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 md:p-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-800">Offline sales review</h1>
          <p className="text-sm text-slate-500">
            Offline POS sales of this branch that the server holds but has not posted.
          </p>
        </div>
        <button type="button" onClick={load} disabled={loading}
          className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-[#F5C742] hover:bg-[#FFF8E7] disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-3 rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] p-3 text-sm text-slate-700">{notice}</p>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-[#FFF8E7] text-left text-slate-700">
            <tr>
              {["Offline ref", "Sold at", "Terminal / cashier", "Items", "Total", "Status and reason", ""].map((h, i) => (
                <th key={i} className="px-3 py-2 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.recordId} className="border-t border-slate-100 align-top">
                <td className="px-3 py-2 font-medium text-slate-800">{row.ref || `#${row.seq}`}</td>
                <td className="px-3 py-2">
                  {when(row.capturedAt)}
                  <div className="text-xs text-slate-500">received {when(row.receivedAt)}</div>
                  {row.fromStoreHub && <div className="text-xs font-semibold text-slate-600">copy from store hub</div>}
                </td>
                <td className="px-3 py-2">
                  {row.terminalId}
                  <div className="text-xs text-slate-500">{row.cashier} · session {row.sessionId}</div>
                </td>
                <td className="px-3 py-2">
                  {(row.lines || []).map((l, i) => (
                    <div key={i}>{l.qty} × {l.name}</div>
                  ))}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{money(row.totalMinor)}</td>
                <td className="px-3 py-2">
                  <span className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${STATE_STYLE[row.state] || ""}`}>
                    {row.state}{row.code ? ` · ${row.code}` : ""}
                  </span>
                  {row.detail && <div className="mt-1 max-w-sm text-xs text-slate-500">{row.detail}</div>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-right">
                  <button type="button" onClick={() => open("post", row)}
                    className="rounded-md bg-[#F5C742] px-3 py-1 text-xs font-semibold text-slate-900">Post</button>
                  {row.state !== "RECEIVED" && (
                    <button type="button" onClick={() => open("resolve", row)}
                      className="ml-2 rounded-md border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700">Close</button>
                  )}
                </td>
              </tr>
            ))}
            {!loading && !rows.length && !error && (
              <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No offline sales need review.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <StoreHubsPanel branchId={activeBranch?.id} />

      {dialog && (
        <div role="dialog" aria-modal="true" aria-label={ACTIONS[dialog.action].title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-800">{ACTIONS[dialog.action].title}</h2>
              <button type="button" aria-label="Cancel" disabled={busy} onClick={() => setDialog(null)}><X className="h-5 w-5 text-slate-500" /></button>
            </div>
            <p className="text-sm text-slate-600">{dialog.row.ref} · {money(dialog.row.totalMinor)}</p>
            <p className="mt-2 text-sm text-slate-600">{ACTIONS[dialog.action].help}</p>
            <label className="mt-3 block text-sm font-medium text-slate-700" htmlFor="offline-review-reason">Reason (required)</label>
            <textarea id="offline-review-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" />
            {dialogError && <p role="alert" className="mt-2 text-sm text-red-700">{dialogError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={() => setDialog(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700">Cancel</button>
              <button type="button" disabled={busy || !reason.trim()} onClick={confirm}
                className="rounded-lg bg-[#F5C742] px-3 py-1.5 text-sm font-semibold text-slate-900 disabled:opacity-50">
                {busy ? "Working…" : ACTIONS[dialog.action].button}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
