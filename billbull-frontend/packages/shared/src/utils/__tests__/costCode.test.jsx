import { describe, expect, it } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  decodeCostCode,
  encodeCostCode,
  posCostDisplay,
  resolveCostDisplayMode,
  salesCostDisplay,
  validateCostCodeFormat,
  validateCostCodeKey,
} from '../costCode';
import CostValue from '../../components/CostValue';
import { CartLineCard } from '../../pages/Sales/POS/features/cart/CartLineCard';

// The key from the client's sheet: N=1 E=2 W=3 B=4 O=5 D=6 H=7 U=8 R=9 Q=0.
const KEY = 'NEWBODHURQ';

describe('encodeCostCode', () => {
  it('maps every digit through the key, 1..9 then 0', () => {
    expect(encodeCostCode(1234567890, KEY)).toBe('NEWBODHURQ');
  });

  it('drops .00 and keeps other decimals', () => {
    expect(encodeCostCode(125, KEY)).toBe('NEO');
    expect(encodeCostCode(125.0, KEY)).toBe('NEO');
    expect(encodeCostCode(12.5, KEY)).toBe('NE.OQ');
    expect(encodeCostCode(99.95, KEY)).toBe('RR.RO');
    expect(encodeCostCode(0.75, KEY)).toBe('Q.HO');
    expect(encodeCostCode(0, KEY)).toBe('Q');
  });

  it('rounds to two decimals like the amount would show', () => {
    expect(encodeCostCode(10.005, KEY)).toBe(encodeCostCode(Number((10.005).toFixed(2)), KEY));
    expect(encodeCostCode('45.10', KEY)).toBe('BO.NQ');
  });

  it('marks negatives (a negative profit) with a minus', () => {
    expect(encodeCostCode(-12.5, KEY)).toBe('-NE.OQ');
  });

  it('is case-insensitive about the key and returns "" for unusable input', () => {
    expect(encodeCostCode(125, 'newbodhurq')).toBe('NEO');
    expect(encodeCostCode(null, KEY)).toBe('');
    expect(encodeCostCode('', KEY)).toBe('');
    expect(encodeCostCode('abc', KEY)).toBe('');
    expect(encodeCostCode(125, 'NEWBOD')).toBe('');
    expect(encodeCostCode(125, '')).toBe('');
  });

  it('round-trips through decodeCostCode', () => {
    [0, 1, 7.5, 12.5, 125, 1480, 99.95, 3020.07].forEach((n) => {
      expect(decodeCostCode(encodeCostCode(n, KEY), KEY)).toBeCloseTo(n, 2);
    });
    expect(decodeCostCode('NEX', KEY)).toBeNaN();
  });
});

describe('validateCostCodeKey', () => {
  it('accepts ten distinct letters', () => {
    expect(validateCostCodeKey(KEY)).toBeNull();
    expect(validateCostCodeKey(' newbodhurq ')).toBeNull();
  });

  it('rejects wrong length, non-letters and repeats', () => {
    expect(validateCostCodeKey('')).toMatch(/Enter the 10-letter/);
    expect(validateCostCodeKey('NEWBOD')).toMatch(/exactly 10/);
    expect(validateCostCodeKey('NEWBODHUR1')).toMatch(/only the letters/);
    expect(validateCostCodeKey('NEWBODHURN')).toMatch(/'N' repeats/);
  });
});

describe('display mode resolution', () => {
  it('never falls back to plain figures when Cost Code has no usable key', () => {
    expect(resolveCostDisplayMode('COST_CODE', '')).toBe('HIDDEN');
    expect(resolveCostDisplayMode('COST_CODE', KEY)).toBe('COST_CODE');
  });

  it('defaults the Sales module to NORMAL and the till to HIDDEN', () => {
    expect(salesCostDisplay(null).mode).toBe('NORMAL');
    expect(salesCostDisplay({ costDisplayMode: 'COST_CODE', costCodeKey: KEY })).toMatchObject({ mode: 'COST_CODE', key: KEY, format: { key: KEY, prefix: '', suffix: '', decimalMark: '' } });
    expect(posCostDisplay(null).mode).toBe('HIDDEN');
    expect(posCostDisplay({ costDisplayMode: null }).mode).toBe('HIDDEN');
    expect(posCostDisplay({ costDisplayMode: 'NORMAL' }).mode).toBe('NORMAL');
  });
});

describe('CostValue', () => {
  it('renders the code in Cost Code mode and nothing when hidden', () => {
    const { rerender, container } = render(<CostValue value={125.5} display={{ mode: 'COST_CODE', key: KEY }} />);
    expect(screen.getByTestId('cost-code').textContent).toBe('NEO.OQ');
    rerender(<CostValue value={125.5} display={{ mode: 'HIDDEN', key: KEY }} />);
    expect(container.textContent).toBe('');
  });

  it('uses renderAmount for a normal amount', () => {
    render(<CostValue value={125.5} display={{ mode: 'NORMAL' }} renderAmount={(v) => `AED ${v.toFixed(2)}`} />);
    expect(screen.getByText('AED 125.50')).toBeTruthy();
  });
});

describe('POS cart line cost', () => {
  const item = { id: 1, name: 'Tile', code: 'T1', quantity: 2, price: 45, total: 90, cost: 30.5, unit: 'PCS' };
  const fmt = (v) => `AED ${Number(v || 0).toFixed(2)}`;

  it('shows no cost by default', () => {
    render(<CartLineCard item={item} posSettings={{}} formatCurrency={fmt} />);
    expect(screen.queryByTestId('cart-line-cost')).toBeNull();
  });

  it('shows the coded cost when the branch uses Cost Code', () => {
    render(<CartLineCard item={item} posSettings={{ costDisplayMode: 'COST_CODE', costCodeKey: KEY }} formatCurrency={fmt} />);
    expect(screen.getByTestId('cart-line-cost').textContent).toBe('CWQ.OQ');
  });

  it('shows the amount when the branch uses Normal Cost', () => {
    render(<CartLineCard item={item} posSettings={{ costDisplayMode: 'NORMAL' }} formatCurrency={fmt} />);
    expect(screen.getByTestId('cart-line-cost').textContent).toBe('CostAED 30.50');
  });

  it('shows nothing in Cost Code mode while the key is missing', () => {
    render(<CartLineCard item={item} posSettings={{ costDisplayMode: 'COST_CODE' }} formatCurrency={fmt} />);
    expect(screen.queryByTestId('cart-line-cost')).toBeNull();
  });
});

describe('cost code prefix / suffix / decimal mark', () => {
  const FORMAT = { key: KEY, prefix: 'Z', suffix: 'A', decimalMark: 'X' };

  it('wraps every code in the constant prefix/suffix and writes the decimal mark instead of "."', () => {
    expect(encodeCostCode(12, FORMAT)).toBe('ZNEA');
    expect(encodeCostCode(12.5, FORMAT)).toBe('ZNEXOQA');
    expect(encodeCostCode(125, FORMAT)).toBe('ZNEOA');
    expect(encodeCostCode(-12.5, FORMAT)).toBe('-ZNEXOQA');
    expect(encodeCostCode(12.5, { key: KEY, decimalMark: 'x' })).toBe('NEXOQ');
    expect(encodeCostCode(12.5, { key: KEY, prefix: 'z' })).toBe('ZNE.OQ');
  });

  it('a bare key still encodes exactly as before', () => {
    expect(encodeCostCode(12.5, { key: KEY })).toBe('NE.OQ');
    expect(encodeCostCode(12.5, KEY)).toBe('NE.OQ');
  });

  it('round-trips, including affixes that reuse key letters', () => {
    const reuse = { key: KEY, prefix: 'R', suffix: 'NE', decimalMark: 'X' };
    [0, 7.5, 12, 12.5, 125, 1480, 99.95, -3020.07].forEach((n) => {
      expect(decodeCostCode(encodeCostCode(n, FORMAT), FORMAT)).toBeCloseTo(n, 2);
      expect(decodeCostCode(encodeCostCode(n, reuse), reuse)).toBeCloseTo(n, 2);
    });
    expect(decodeCostCode('NEA', FORMAT)).toBeNaN();
    expect(decodeCostCode('ZA', FORMAT)).toBeNaN();
  });

  it('refuses a decimal mark that is a digit letter, and long or non-letter affixes', () => {
    expect(validateCostCodeFormat(FORMAT)).toBeNull();
    expect(validateCostCodeFormat({ key: KEY, decimalMark: 'D' })).toMatch(/'D' is already a digit/);
    expect(validateCostCodeFormat({ key: KEY, prefix: 'ZZZZ' })).toMatch(/at most 3/);
    expect(validateCostCodeFormat({ key: KEY, suffix: 'A1' })).toMatch(/only the letters/);
    expect(validateCostCodeFormat({ key: '', prefix: 'Z' })).toMatch(/Enter the 10-letter/);
    // An invalid format never leaks a half-encoded code.
    expect(encodeCostCode(12.5, { key: KEY, decimalMark: 'D' })).toBe('');
  });

  it('reaches the screens through the settings objects', () => {
    const settings = { costDisplayMode: 'COST_CODE', costCodeKey: KEY, costCodePrefix: 'Z', costCodeSuffix: 'A', costCodeDecimalMark: 'X' };
    const display = salesCostDisplay(settings);
    expect(display.mode).toBe('COST_CODE');
    render(<CostValue value={12.5} display={display} />);
    expect(screen.getByTestId('cost-code').textContent).toBe('ZNEXOQA');
    // A broken format hides cost on the till rather than showing plain figures.
    expect(posCostDisplay({ ...settings, costCodeDecimalMark: 'D' }).mode).toBe('HIDDEN');
  });

  it('shows the formatted code on a POS cart line', () => {
    const item = { id: 1, name: 'Tile', code: 'T1', quantity: 2, price: 45, total: 90, cost: 30.5, unit: 'PCS' };
    render(<CartLineCard item={item} formatCurrency={(v) => String(v)} posSettings={{
      costDisplayMode: 'COST_CODE', costCodeKey: KEY, costCodePrefix: 'Z', costCodeSuffix: 'A', costCodeDecimalMark: 'X',
    }} />);
    expect(screen.getByTestId('cart-line-cost').textContent).toBe('CZWQXOQA');
  });
});
