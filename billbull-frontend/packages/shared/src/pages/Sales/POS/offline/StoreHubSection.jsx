import { useState } from 'react';
import { pairStoreHub, unpairStoreHub } from './storeHub';

const field = 'w-full rounded-lg border border-[#CBD5E1] px-2 py-1.5 text-xs';
const button = 'rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-semibold text-[#334155] hover:border-[#F5C742] hover:bg-[#FFF8E7] disabled:opacity-50';

/** The store hub part of the offline panel. Shown only in the desktop app, which can reach a hub. */
export default function StoreHubSection({ hub, canManage, enrolled }) {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!hub?.supported) return null;

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(e?.message || String(e)); } finally { setBusy(false); }
  };

  const connection = !hub.paired ? 'Not paired'
    : hub.reachable === false ? `${hub.name} · unavailable`
      : `${hub.name}${hub.reachable ? ' · connected' : ''}`;

  return (
    <section className="mt-4 rounded-xl border border-slate-200 p-3 text-xs" data-testid="store-hub-section">
      <div className="flex justify-between gap-3">
        <span className="font-semibold text-[#26333C]">Store hub</span>
        <span data-testid="store-hub-connection" className={hub.paired && hub.reachable === false ? 'font-semibold text-amber-700' : 'text-[#334155]'}>{connection}</span>
      </div>
      {hub.paired && (
        <div className="mt-1 flex justify-between gap-3">
          <span className="text-gray-500">Sales not yet copied</span>
          <span data-testid="store-hub-uncopied">{hub.uncopied}</span>
        </div>
      )}
      {hub.paired && hub.reachable === false && (
        <p className="mt-1 text-amber-700">Store hub unavailable. Sales continue on this till.</p>
      )}
      {hub.warning && <p className="mt-1 text-amber-700" data-testid="store-hub-warning">{hub.warning}</p>}
      {(error || (hub.paired && hub.error)) && <p className="mt-1 text-red-700" role="alert">{error || hub.error}</p>}
      {canManage && !hub.paired && enrolled && (
        <form className="mt-2 space-y-1.5" onSubmit={(e) => { e.preventDefault(); void run(() => pairStoreHub(address, code)); }}>
          <input className={field} data-testid="store-hub-address" aria-label="Store hub address" placeholder="Hub address, e.g. 192.168.1.10"
            value={address} onChange={(e) => setAddress(e.target.value)} />
          <input className={field} data-testid="store-hub-code" aria-label="Pairing code" placeholder="Pairing code from the hub"
            value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" data-testid="store-hub-pair" className={button} disabled={busy || !address.trim() || !code.trim()}>
            {busy ? 'Pairing…' : 'Pair with store hub'}
          </button>
        </form>
      )}
      {canManage && hub.paired && (
        <button type="button" className={`${button} mt-2`} disabled={busy} onClick={() => run(unpairStoreHub)}>Unpair</button>
      )}
    </section>
  );
}
