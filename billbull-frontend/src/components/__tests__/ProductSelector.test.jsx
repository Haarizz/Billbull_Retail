import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';

// The product browser behind "Select Items from Products / Services" (Sales Invoice, Quotation,
// Sales Order, Delivery Note, purchase screens). The redesign changed only the presentation;
// these pin the selection flow every caller depends on.

vi.mock('@billbull/shared/api/productsApi', () => ({
    getProductsList: vi.fn(),
    getProductById: vi.fn(),
}));
vi.mock('@billbull/shared/api/departmentsApi', () => ({
    getDepartments: vi.fn(async () => [{ id: 3, name: 'OIL' }, { id: 4, name: 'GENERAL' }]),
}));
vi.mock('@billbull/shared/api/brandsApi', () => ({
    getBrands: vi.fn(async () => [{ id: 9, name: 'Toyota' }]),
}));
vi.mock('@billbull/shared/api/stockAvailabilityApi', () => ({
    getStockAvailability: vi.fn(),
}));
vi.mock('@billbull/shared/context/BranchContext', () => ({
    useBranch: () => ({ activeBranchId: 1 }),
}));
vi.mock('@billbull/shared/components/inventory/QuickAddProductModal', () => ({
    default: () => null,
}));

import { getProductsList } from '@billbull/shared/api/productsApi';
import { getStockAvailability } from '@billbull/shared/api/stockAvailabilityApi';
import ProductSelector from '../ProductSelector';

const product = (over = {}) => ({
    id: 1,
    code: '08880-84356',
    name: '0W-20 OIL TOYOTA 1L',
    sku: '08880-84356',
    departmentName: 'OIL',
    brandName: 'Toyota',
    unitName: 'PCS',
    stock: 7,
    cost: 20,
    retailPrice: 25,
    zoneName: 'Zone A',
    locatorName: 'RAK-A',
    ...over,
});

const PAGE = {
    content: [
        product(),
        product({ id: 2, code: '08880-84355', name: '0W-20 OIL TOYOTA 4L', sku: '08880-84355', stock: 0, cost: 100, retailPrice: 110 }),
    ],
    totalElements: 2,
    totalPages: 1,
    page: 0,
};

const renderSelector = (props = {}) => {
    const handlers = { onClose: vi.fn(), onSelect: vi.fn(), onInlineAdd: vi.fn() };
    render(
        <ProductSelector
            isOpen
            onClose={handlers.onClose}
            onSelect={handlers.onSelect}
            onInlineAdd={handlers.onInlineAdd}
            actionLabel="Add to Invoice"
            mode="sales"
            {...props}
        />,
    );
    return handlers;
};

const searchInput = () => screen.getByPlaceholderText('Search by item code, name, SKU, barcode...');

beforeEach(() => {
    // jsdom has no layout, so no scrollIntoView; the keyboard handler calls it.
    Element.prototype.scrollIntoView = vi.fn();
    localStorage.clear();
    getProductsList.mockReset();
    getProductsList.mockResolvedValue(PAGE);
    getStockAvailability.mockReset();
    getStockAvailability.mockResolvedValue({ locations: [], incomingLpos: [] });
});

describe('ProductSelector', () => {
    it('lists products with stock, rack location and price', async () => {
        renderSelector();
        expect(await screen.findAllByText('0W-20 OIL TOYOTA 1L')).not.toHaveLength(0);
        expect(screen.getAllByTestId('product-rack-location')[0]).toHaveTextContent('Zone: Zone A');
        expect(screen.getAllByTestId('product-rack-location')[0]).toHaveTextContent('Locator: RAK-A');
        expect(screen.getByText(/Showing/)).toHaveTextContent('Showing 1–2 of 2 product(s)');
    });

    it('clicking Select adds the item with defaults and closes the picker', async () => {
        const h = renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.click(screen.getAllByRole('button', { name: /^Select$/ })[0]);
        expect(h.onInlineAdd).toHaveBeenCalledTimes(1);
        const [added, qty, price, disc] = h.onInlineAdd.mock.calls[0];
        expect(added.id).toBe(1);
        expect([qty, price, disc]).toEqual([1, 25, 0]);
        expect(h.onClose).toHaveBeenCalled();
    });

    it('Enter opens qty / price / disc entry and Tab through them adds the line', async () => {
        const h = renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.keyDown(searchInput(), { key: 'Enter' });

        const qty = await screen.findByLabelText('Qty');
        fireEvent.change(qty, { target: { value: '3' } });
        fireEvent.keyDown(qty, { key: 'Tab' });
        const price = screen.getByLabelText('Price');
        fireEvent.change(price, { target: { value: '24' } });
        fireEvent.keyDown(price, { key: 'Tab' });
        const disc = screen.getByLabelText('Disc %');
        fireEvent.change(disc, { target: { value: '10' } });

        expect(screen.getByText(/Line total/)).toBeInTheDocument();

        fireEvent.keyDown(disc, { key: 'Tab' });
        expect(h.onInlineAdd).toHaveBeenCalledTimes(1);
        const [added, q, p, d] = h.onInlineAdd.mock.calls[0];
        expect(added.id).toBe(1);
        expect([q, p, d]).toEqual([3, 24, 10]);
        expect(h.onClose).not.toHaveBeenCalled();
    });

    it('warns when the entered quantity exceeds stock on hand', async () => {
        renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.keyDown(searchInput(), { key: 'Enter' });
        fireEvent.change(await screen.findByLabelText('Qty'), { target: { value: '9' } });
        expect(screen.getByText(/Qty exceeds stock on hand \(7\)/)).toBeInTheDocument();
    });

    it('Tab from the search box picks the highlighted product and closes', async () => {
        const h = renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.keyDown(searchInput(), { key: 'ArrowDown' });
        fireEvent.keyDown(searchInput(), { key: 'Tab' });
        expect(h.onSelect).toHaveBeenCalledTimes(1);
        expect(h.onSelect.mock.calls[0][0].id).toBe(2);
        expect(h.onClose).toHaveBeenCalled();
    });

    it('Escape closes the picker', async () => {
        const h = renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.keyDown(searchInput(), { key: 'Escape' });
        expect(h.onClose).toHaveBeenCalled();
    });

    it('without onInlineAdd, the card button uses the action label and calls onSelect', async () => {
        const h = renderSelector({ onInlineAdd: null });
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.click(screen.getAllByRole('button', { name: /Add to Invoice/ })[0]);
        expect(h.onSelect).toHaveBeenCalledTimes(1);
        expect(h.onClose).toHaveBeenCalled();
    });

    it('department filter and sort are sent to the server and restart at page 1', async () => {
        renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        await screen.findByRole('option', { name: 'OIL' });

        fireEvent.change(screen.getByTitle('Department'), { target: { value: '3' } });
        await waitFor(() => {
            const last = getProductsList.mock.calls.at(-1);
            expect(last[0]).toBe(0);           // page
            expect(last[5]).toBe('3');         // departmentId
        });

        fireEvent.change(screen.getByTitle('Sort'), { target: { value: 'code' } });
        await waitFor(() => expect(getProductsList.mock.calls.at(-1)[9]).toBe('code'));
        expect(localStorage.getItem('billbull_product_selector_sort')).toBe('code');
    });

    it('a custom fetch function hides the server filters', async () => {
        const customFetchFn = vi.fn(async () => PAGE);
        renderSelector({ customFetchFn });
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        expect(screen.queryByTitle('Department')).toBeNull();
        expect(customFetchFn).toHaveBeenCalled();
        expect(getProductsList).not.toHaveBeenCalled();
    });

    it('COST_CODE hides the GP so the cost cannot be worked out', async () => {
        renderSelector({ costDisplay: { mode: 'COST_CODE', key: 'ABCDEFGHIJ' } });
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        expect(screen.queryByText(/GP /)).toBeNull();
        expect(screen.queryByText('Gross margin')).toBeNull();
    });

    it('Cards view is remembered', async () => {
        renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        fireEvent.click(screen.getByTitle('Cards'));
        expect(localStorage.getItem('billbull_product_selector_view')).toBe('cards');
        const list = screen.getAllByTestId('product-rack-location')[0].closest('.rounded-lg');
        expect(within(list).getByText('0W-20 OIL TOYOTA 1L')).toBeInTheDocument();
    });

    it('shows incoming stock from open LPOs for the highlighted item', async () => {
        getStockAvailability.mockResolvedValue({
            locations: [],
            incomingLpos: [
                { lpoNumber: 'LPO-2026-0041', supplierName: 'Al Futtaim Parts', quantity: 24, uom: 'PCS', expectedDate: '2099-01-15' },
                { lpoNumber: 'LPO-2026-0007', supplierName: 'Gulf Motors', quantity: 6, uom: 'PCS', expectedDate: '2020-01-01' },
            ],
        });
        renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        const panel = await screen.findByTestId('incoming-lpos');
        await waitFor(() => expect(within(panel).getByText('LPO-2026-0041')).toBeInTheDocument());
        expect(getStockAvailability).toHaveBeenCalledWith('08880-84356', expect.anything());
        expect(within(panel).getByText('Al Futtaim Parts')).toBeInTheDocument();
        expect(within(panel).getByText(/Overdue/)).toBeInTheDocument();
        expect(screen.getByTestId('incoming-on-order')).toHaveTextContent('+ 30 on order');
    });

    it('says when there are no open LPOs, and degrades quietly without access', async () => {
        renderSelector();
        await screen.findAllByText('0W-20 OIL TOYOTA 1L');
        expect(await screen.findByText('No open purchase orders for this item.')).toBeInTheDocument();

        getStockAvailability.mockRejectedValue(Object.assign(new Error('Forbidden'), { response: { status: 403 } }));
        fireEvent.keyDown(searchInput(), { key: 'ArrowDown' });
        expect(await screen.findByText('Incoming orders unavailable.')).toBeInTheDocument();
    });
});
