import React, { useCallback, useEffect, useState } from "react";
import { enrolStoreHub, listStoreHubs, revokeStoreHub } from "@billbull/shared/api/posOfflineApi";

const errorText = (e) => e?.response?.data?.message || e?.message || "Request failed";
const field = "w-full rounded-lg border border-slate-300 p-2 text-sm";
const button = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-[#F5C742] hover:bg-[#FFF8E7] disabled:opacity-50";

/** The branch's store hubs. The server allows only administrators; others do not see the panel. */
export default function StoreHubsPanel({ branchId }) {
  const [hubs, setHubs] = useState(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [command, setCommand] = useState("");
  const [revoking, setRevoking] = useState(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setHubs(await listStoreHubs());
    } catch {
      setHubs(null);
    }
  }, []);

  useEffect(() => { load(); }, [load, branchId]);

  if (!hubs) return null;

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const add = (e) => {
    e.preventDefault();
    run(async () => {
      const res = await enrolStoreHub({ name: name.trim(), publicKeySpki: key.trim() });
      setCommand(`BillBullStoreHub enroll --cloud ${window.location.origin} --hub-id ${res.hubId} --branch ${res.branchId} --tenant ${res.tenant}`);
      setName("");
      setKey("");
    });
  };

  return (
    <section className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
      <button type="button" className="flex w-full items-center justify-between text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-semibold text-slate-800">Store hubs ({hubs.filter((h) => h.status === "ACTIVE").length} active)</span>
        <span className="text-sm text-slate-500">{open ? "Hide" : "Manage"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <ul className="space-y-2">
            {hubs.map((h) => (
              <li key={h.hubId} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-sm">
                <span>
                  <span className="font-medium text-slate-800">{h.name}</span>
                  <span className="ml-2 text-slate-500">
                    {h.status === "ACTIVE" ? "Active" : "Revoked"} · last deposit {h.lastDepositAt ? new Date(h.lastDepositAt).toLocaleString() : "never"}
                  </span>
                </span>
                {h.status === "ACTIVE" && (
                  <button type="button" className={button} onClick={() => { setRevoking(h.hubId); setReason(""); }}>Revoke</button>
                )}
                {revoking === h.hubId && (
                  <span className="flex w-full gap-2">
                    <input className={field} aria-label="Reason for revoking" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button type="button" className={button} disabled={busy || !reason.trim()}
                      onClick={() => run(async () => { await revokeStoreHub(h.hubId, reason.trim()); setRevoking(null); })}>Confirm</button>
                    <button type="button" className={button} onClick={() => setRevoking(null)}>Cancel</button>
                  </span>
                )}
              </li>
            ))}
            {!hubs.length && <li className="text-sm text-slate-500">No hubs yet.</li>}
          </ul>
          <form onSubmit={add} className="space-y-2">
            <p className="text-sm text-slate-600">Paste the public key the Store Hub installer showed (Start menu → BillBull Store Hub → Show public key).</p>
            <input className={field} aria-label="Hub name" placeholder="Hub name" value={name} onChange={(e) => setName(e.target.value)} />
            <textarea className={field} rows={2} aria-label="Hub public key" placeholder="Hub public key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button type="submit" className={button} disabled={busy || !name.trim() || !key.trim()}>Add hub</button>
          </form>
          {command && (
            <div className="rounded-lg border border-[#FDE6A9] bg-[#FFF8E7] p-3 text-sm text-slate-700">
              On the hub computer, open Start menu → BillBull Store Hub → Store Hub command prompt and run:
              <code className="mt-1 block break-all">{command}</code>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
