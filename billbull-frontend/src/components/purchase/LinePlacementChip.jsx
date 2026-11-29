import React, { useState } from 'react';
import { MapPin } from 'lucide-react';
import { describePlacement } from '../../utils/receivingLocation';

// Where one purchase line will be (or was) put away, with an inline picker to override it.
// Used by the GRN and purchase invoice editors.
const TONES = {
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  slate: 'bg-slate-50 text-slate-500 border-slate-200',
};

const LinePlacementChip = ({ placement, pickedBinId, binOptions, readOnly, onPick }) => {
  const [isEditing, setIsEditing] = useState(false);
  const view = describePlacement(placement);
  if (!view && readOnly) return null;

  if (isEditing && !readOnly) {
    return (
      <select
        autoFocus
        aria-label="Put-away bin for this line"
        className="mt-1 w-full max-w-[320px] text-[11px] border border-slate-300 rounded px-1.5 py-1 bg-white text-slate-700"
        value={pickedBinId || ''}
        onBlur={() => setIsEditing(false)}
        onChange={(e) => {
          onPick(e.target.value ? Number(e.target.value) : null);
          setIsEditing(false);
        }}
      >
        <option value="">Automatic (home bin, else Receiving)</option>
        {(binOptions || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }

  const tone = TONES[view?.tone] || TONES.slate;
  return (
    <button
      type="button"
      disabled={readOnly}
      title={readOnly ? undefined : 'Change the bin for this line'}
      onClick={() => setIsEditing(true)}
      className={`mt-1 inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${tone} ${readOnly ? 'cursor-default' : 'hover:brightness-95'}`}
    >
      <MapPin className="h-3 w-3 shrink-0" />
      <span className="truncate">{view ? view.text : 'Set bin'}</span>
      {view?.tag && <span className="shrink-0 font-normal opacity-75">· {view.tag}</span>}
    </button>
  );
};

export default LinePlacementChip;
