import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: hour === 10 ? 3 : 0, amount: hour === 10 ? 950 : 0 }));
const payload = {
  generatedAt: '2026-12-10T10:00:00Z',
  totals: { clients: 2, clientsOnline: 1, devicesOnline: 1, peopleOnline: 1, appsOnline: {}, clientsWithSales: 1, clientsSoldToday: 1,
    clientsSelling: 1, salesInvoices: 3, salesAmount: { AED: 950 }, yesterdaySameTimeAmount: { AED: 500 }, returnsAmount: { AED: 0 } },
  history: [],
  clients: [
    { tenantId: 1, code: 'royaltools', name: 'Royaltools', status: 'ACTIVE', connection: 'ONLINE', selling: true, devicesOnline: 1, peopleOnline: 1,
      appsOnline: {}, activeToday: 2, pos: { terminalsOnline: 1, terminalsTotal: 5 }, sales: { invoicesToday: 3 }, history: [],
      devices: [], openPosSessions: [{ id: 30, cashier: 'asma', openedAt: '2026-12-10T05:00:00Z', salesInvoices: 3, salesAmount: 950 }],
      salesPulse: { currency: 'AED', businessDate: '2026-12-10',
        today: { invoices: 3, amount: 950, avgTicket: 316.67, posInvoices: 3, posAmount: 950, backOfficeInvoices: 0, backOfficeAmount: 0,
          drafts: 1, cancelled: 0, last15MinInvoices: 1, lastHourInvoices: 2, lastHourAmount: 600, lastSaleAt: '2026-12-10T09:58:00Z',
          lastSaleAmount: 200, lastSaleChannel: 'POS', lastSaleBranch: 'Main Branch' },
        yesterday: { invoices: 8, amount: 2000, sameTimeInvoices: 2, sameTimeAmount: 500 }, returns: { count: 0, amount: 0 },
        hourly, days: [{ date: '2026-12-09', invoices: 8, amount: 2000 }, { date: '2026-12-10', invoices: 3, amount: 950 }],
        byBranch: [{ name: 'Main Branch', invoices: 3, amount: 950 }], byPayment: [{ mode: 'Cash', invoices: 3, amount: 950 }],
        byCashier: [{ userId: 4, username: 'asma', fullName: 'Asma Employee', invoices: 3, amount: 950 }] } },
    { tenantId: 2, code: 'old', name: 'Old Build', status: 'ACTIVE', connection: 'OFFLINE', devicesOnline: 0, peopleOnline: 0, appsOnline: {},
      sales: { invoicesToday: 4 }, history: [], devices: [], openPosSessions: [] },
  ],
};

vi.mock('../api/client', () => ({
  platformApi: { liveClients: () => Promise.resolve(payload) },
  errorMessage: () => 'Request failed',
}));

import LiveClientsPage from '../pages/LiveClientsPage';

describe('LiveClientsPage sales', () => {
  it('shows fleet sales, the leaderboard and a client sales panel', async () => {
    render(<MemoryRouter><LiveClientsPage /></MemoryRouter>);
    expect(await screen.findByText('Leaderboard')).toBeTruthy();
    expect(screen.getAllByText('AED 950').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Selling').length).toBeGreaterThan(0);
    // The busiest client opens on first load: its sales panel and session sales show.
    expect(screen.getByText('By cashier')).toBeTruthy();
    expect(screen.getByText('Asma Employee (asma)')).toBeTruthy();
    expect(screen.getByText('Session sales')).toBeTruthy();
    // A client without the sales pulse still shows its invoice count.
    fireEvent.click(screen.getByText('Old Build'));
    expect(await screen.findByText(/Sales amounts show once this client runs a build/)).toBeTruthy();
    // Selling-now tab keeps only selling clients.
    fireEvent.click(screen.getByRole('tab', { name: /Selling now/ }));
    expect(screen.queryByText('Old Build')).toBeNull();
  });
});
