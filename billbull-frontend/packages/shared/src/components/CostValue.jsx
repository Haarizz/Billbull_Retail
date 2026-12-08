import React from 'react';
import CurrencyAmount from './CurrencyAmount';
import { COST_DISPLAY_MODES, encodeCostCode } from '../utils/costCode';

/**
 * A cost (or a cost-derived amount such as profit) as the screen's cost display asks:
 * NORMAL → the amount, COST_CODE → the amount in the shop's letter cipher, HIDDEN → nothing.
 *
 * `display` is `{ mode, key, format }` from salesCostDisplay()/posCostDisplay(). `renderAmount`
 * overrides how a NORMAL amount is drawn (defaults to CurrencyAmount with the extra props).
 */
const CostValue = ({ value, display, className = '', renderAmount, ...amountProps }) => {
  const mode = display?.mode || COST_DISPLAY_MODES.NORMAL;
  if (mode === COST_DISPLAY_MODES.HIDDEN) return null;
  if (mode === COST_DISPLAY_MODES.COST_CODE) {
    const code = encodeCostCode(value, display?.format ?? display?.key);
    return (
      <span className={`font-mono tracking-wider ${className}`} data-testid="cost-code" data-bb-skip-aed-symbol="true">
        {code || '—'}
      </span>
    );
  }
  if (renderAmount) return renderAmount(value);
  return <CurrencyAmount value={value} className={className} {...amountProps} />;
};

export default CostValue;
