import { describe, expect, it } from 'vitest';
import { generateDocumentPrintHtml } from '../documentTemplateRenderer';

const printData = {
    title: 'TAX INVOICE',
    docNo: 'INV-1',
    date: '2026-10-01',
    vatMode: 'EXCLUSIVE',
    customer: { name: 'Test Customer' },
    items: [
        { code: 'PRD-WITH-IMG', name: 'Camera Box', image: 'https://example.test/cam.png', shortDesc: 'Weatherproof housing', qty: 1, price: 20, total: 20 },
        { code: 'PRD-NO-IMG', name: 'Pipe and Conduits', shortDesc: 'PVC 20mm', qty: 1, price: 450, total: 450 },
    ],
    totals: { subTotal: 470, grandTotal: 470, currency: 'AED' },
    meta: {},
};

const template = (settings) => ({
    id: 1,
    name: 'Invoice',
    category: 'Sales Invoice',
    columns: {},
    displayOptions: { salesDesignerSettings: { colProductImage: true, colDescription: true, showShortDescription: true, ...settings } },
});

const render = (settings = {}) => generateDocumentPrintHtml(template(settings), printData, {});

describe('documentTemplateRenderer — item columns', () => {
    it('leaves the image cell empty when a product has no image', () => {
        const html = render();
        expect(html).toContain('cam.png');
        expect(html).not.toMatch(/<div class="item-thumb[^"]*item-thumb-placeholder/);
    });

    it('toggles item name and item code independently', () => {
        const nameOnly = render({ colItemName: true, colItemCode: false });
        expect(nameOnly).toContain('Pipe and Conduits');
        expect(nameOnly).not.toContain('PRD-NO-IMG');

        const codeOnly = render({ colItemName: false, colItemCode: true });
        expect(codeOnly).not.toContain('Pipe and Conduits');
        expect(codeOnly).toContain('PRD-NO-IMG');
        expect(codeOnly).toContain('Product / Services');

        const neither = render({ colItemName: false, colItemCode: false });
        expect(neither).not.toContain('>Product / Services<');
    });

    it('keeps old templates (colItemCode only) showing both name and code', () => {
        const html = render({ colItemCode: true });
        expect(html).toContain('Pipe and Conduits');
        expect(html).toContain('PRD-NO-IMG');
    });

    it('puts the description in its own column by default', () => {
        const html = render();
        expect(html).toContain('Description of Product / Services');
        expect(html).not.toContain('class="description-below"');
    });

    it('stacks the description below the product name when asked', () => {
        const html = render({ descriptionPlacement: 'below' });
        expect(html).not.toContain('Description of Product / Services');
        expect(html).toContain('class="description-below"');
        expect(html).toContain('PVC 20mm');
    });

    it('falls back to a separate column when the product column is hidden', () => {
        const html = render({ descriptionPlacement: 'below', colItemName: false, colItemCode: false });
        expect(html).toContain('Description of Product / Services');
        expect(html).toContain('PVC 20mm');
    });
});
