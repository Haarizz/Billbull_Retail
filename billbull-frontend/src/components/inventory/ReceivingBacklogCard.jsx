import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Inbox, AlertTriangle, ArrowRight } from 'lucide-react';
import { getReceivingSummary } from '../../api/binMoveApi';

// Stock waiting in each warehouse's Receiving area, flagging lines older than the alert
// threshold (Inventory Settings → receivingAgeAlertDays). Hidden when the user cannot view stock.
const ReceivingBacklogCard = ({ compact = false }) => {
  const navigate = useNavigate();
  const [overview, setOverview] = useState(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getReceivingSummary()
      .then(data => { if (!cancelled) setOverview(data); })
      .catch(() => { if (!cancelled) setHidden(true); });
    return () => { cancelled = true; };
  }, []);

  if (hidden || !overview) return null;
  const rows = overview.warehouses || [];
  const overdue = rows.reduce((n, r) => n + (r.overdueLines || 0), 0);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
          <Inbox className="h-4 w-4 text-[#F5C742]" /> Waiting for putaway
        </h3>
        {overdue > 0 && (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
            <AlertTriangle className="h-3 w-3" /> {overdue} over {overview.alertDays} day{overview.alertDays === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400">All Receiving areas are clear.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map(r => (
            <li key={r.warehouseId}>
              <button type="button"
                onClick={() => navigate('/inventory/putaway', { state: { warehouseId: r.warehouseId } })}
                className="w-full flex items-center gap-3 py-2 text-left text-xs hover:bg-slate-50 rounded">
                <span className="font-medium text-slate-700 flex-1 truncate">{r.warehouseName}</span>
                <span className="text-slate-500">{r.lines} line{r.lines === 1 ? '' : 's'} · {r.units} unit{r.units === 1 ? '' : 's'}</span>
                {!compact && r.oldestDays != null && <span className="text-slate-400">oldest {r.oldestDays}d</span>}
                {r.overdueLines > 0 && <span className="text-amber-700 font-semibold">{r.overdueLines} overdue</span>}
                <ArrowRight className="h-3 w-3 text-slate-400" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default ReceivingBacklogCard;
