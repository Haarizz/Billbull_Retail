import { describe, expect, it } from 'vitest';
import {
  changePct, clientsCsv, filterClients, fleetChange, fleetHourly, formatMoney, formatMoneyMap, salesLeaders, sortClients, vsYesterday,
} from '../pages/live/liveLogic';

const hourly = (h, amount) => Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: hour === h ? 1 : 0, amount: hour === h ? amount : 0 }));
const rows = [
  { tenantId: 1, name: 'Royal Tools', code: 'royaltools', connection: 'ONLINE', selling: true, devicesOnline: 1,
    salesPulse: { currency: 'AED', today: { invoices: 4, amount: 1200.5 }, yesterday: { sameTimeAmount: 1000 }, hourly: hourly(10, 1200.5) } },
  { tenantId: 2, name: 'Geebu', code: 'geebu', connection: 'OFFLINE', selling: false, devicesOnline: 0,
    salesPulse: { currency: 'AED', today: { invoices: 1, amount: 300 }, yesterday: { sameTimeAmount: 0 }, hourly: hourly(10, 300) } },
  { tenantId: 3, name: 'Old build', code: 'old', connection: 'ONLINE', devicesOnline: 2, sales: { invoicesToday: 7 } },
];

describe('sales pulse helpers', () => {
  it('formats money per currency', () => {
    expect(formatMoney(1200.5, 'AED')).toBe('AED 1,201');
    expect(formatMoney(1200.5, 'AED', { decimals: true })).toBe('AED 1,200.50');
    expect(formatMoney(null)).toBe('—');
    expect(formatMoneyMap({ AED: 10, OMR: 2 })).toBe('AED 10 · OMR 2');
    expect(formatMoneyMap({})).toBe('—');
  });

  it('compares with yesterday at the same time', () => {
    expect(changePct(120, 100)).toBe(20);
    expect(changePct(0, 0)).toBe(0);
    expect(changePct(5, 0)).toBeNull();
    expect(vsYesterday(rows[0])).toBe(20);
    expect(vsYesterday(rows[2])).toBeNull();
    expect(fleetChange({ salesAmount: { AED: 150 }, yesterdaySameTimeAmount: { AED: 100 } })).toBe(50);
    expect(fleetChange({ salesAmount: { AED: 1, OMR: 1 } })).toBeNull();
  });

  it('filters, sorts and ranks by sales', () => {
    expect(filterClients(rows, { view: 'selling' }).map((r) => r.code)).toEqual(['royaltools']);
    expect(sortClients(rows, 'salesAmount').map((r) => r.code)).toEqual(['royaltools', 'geebu', 'old']);
    expect(salesLeaders(rows).map((r) => r.code)).toEqual(['royaltools', 'geebu']);
  });

  it('sums hourly lines across clients', () => {
    const h = fleetHourly(rows);
    expect(h).toHaveLength(24);
    expect(h[10]).toEqual({ hour: 10, invoices: 2, amount: 1500.5 });
  });

  it('exports a CSV line per client', () => {
    const csv = clientsCsv(rows).split('\n');
    expect(csv).toHaveLength(4);
    expect(csv[0]).toMatch(/^Client,Code,Status,Selling now/);
    expect(csv[1]).toContain('Royal Tools,royaltools,Online,yes');
    expect(csv[3]).toContain('Old build,old,Online,no');
  });
});
