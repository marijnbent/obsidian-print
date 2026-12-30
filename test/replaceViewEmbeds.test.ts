import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ renderPdfPages: vi.fn() }));
vi.mock('../src/utils/generatePdfContent', () => ({ renderPdfPages: mocks.renderPdfPages }));

import { TFile } from 'obsidian';
import { INCOMPLETE_BASE_MESSAGE } from '../src/utils/generateBasePrintContent';
import { replaceViewEmbeds } from '../src/utils/replaceViewEmbeds';

const pdf = Object.assign(new TFile(), { name: 'Doc.pdf', path: 'Doc.pdf' });
const app = { metadataCache: { getFirstLinkpathDest: () => pdf } };

function createContent(html: string): HTMLElement {
    const content = document.createElement('div');
    content.innerHTML = html;
    return content;
}

function getMockNotices(): string[] {
    return (globalThis as { __obsidianMockNotices?: string[] }).__obsidianMockNotices ?? [];
}

describe('replaceViewEmbeds', () => {
    beforeEach(() => {
        mocks.renderPdfPages.mockReset();
        getMockNotices().length = 0;
    });

    it('prints every row of an embedded base', async () => {
        const content = createContent('<div class="bases-embed"><div class="bases-toolbar">Sort</div></div>');
        const names = Array.from({ length: 80 }, (_, index) => `Note ${index}`);
        const view = {
            config: { getOrder: () => ['file.name'], getDisplayName: () => 'Name' },
            data: {
                properties: ['file.name'],
                data: names.map((basename) => ({ file: { basename }, getValue: () => null }))
            }
        };
        const component = { _children: [{ containerEl: content.firstElementChild, controller: { view } }] };

        await replaceViewEmbeds(app as never, content, component as never, 'Note.md');

        expect(content.querySelectorAll('tbody tr')).toHaveLength(80);
        expect(content.textContent).not.toContain('Sort');
    });

    it('warns when the rows of an embedded base cannot be read', async () => {
        const content = createContent('<div class="bases-embed"><div class="bases-toolbar">Sort</div><div>Row</div></div>');

        await replaceViewEmbeds(app as never, content, { _children: {} } as never, 'Note.md');

        expect(content.textContent).toBe('Row');
        expect(getMockNotices()).toEqual([INCOMPLETE_BASE_MESSAGE]);
    });

    it('prints the chosen page of an embedded PDF', async () => {
        mocks.renderPdfPages.mockResolvedValue([document.createElement('img')]);
        const content = createContent('<span class="pdf-embed" src="Doc.pdf#page=3&height=400"></span>');

        await replaceViewEmbeds(app as never, content, {} as never, 'Note.md');

        expect(mocks.renderPdfPages).toHaveBeenCalledWith(app, pdf, 3);
        expect(content.querySelector('.pdf-embed img')).not.toBeNull();
    });

    it('names an embedded PDF without a page or with a page that fails', async () => {
        mocks.renderPdfPages.mockImplementation(async () => {
            throw new Error('Invalid page');
        });
        vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
        const content = createContent('<span class="pdf-embed" src="Doc.pdf"></span><span class="pdf-embed" src="Doc.pdf#page=99"></span>');

        await replaceViewEmbeds(app as never, content, {} as never, 'Note.md');

        expect(Array.from(content.children, (element) => element.textContent)).toEqual([
            'PDF: Doc.pdf',
            'PDF: Doc.pdf, page 99 (could not be printed)'
        ]);
        expect(getMockNotices()).toEqual(['Could not print page 99 of Doc.pdf.']);
    });

    function createBase(content: HTMLElement, data: object) {
        const view = { config: { getOrder: () => ['file.name'], getDisplayName: () => 'Name' }, data };
        return { _children: [{ containerEl: content.firstElementChild, controller: { view } }] };
    }

    it('uses the plain rows when the groups cannot be read', async () => {
        const content = createContent('<div class="bases-embed"><div>Visible row</div></div>');
        const entries = ['One', 'Two'].map((basename) => ({ file: { basename }, getValue: () => null }));

        await replaceViewEmbeds(app as never, content, createBase(content, {
            properties: ['file.name'], data: entries, groupedData: [{ entries: 'changed' }]
        }) as never, 'Note.md');

        expect(Array.from(content.querySelectorAll('tbody tr'), (row) => row.textContent)).toEqual(['One', 'Two']);
        expect(getMockNotices()).toEqual([]);
    });

    it('warns instead of dropping a row it cannot read', async () => {
        const content = createContent('<div class="bases-embed"><div>Visible row</div></div>');

        await replaceViewEmbeds(app as never, content, createBase(content, {
            properties: ['file.name'], data: [{ getValue: () => null }, { getValue: 'changed' }]
        }) as never, 'Note.md');

        expect(content.textContent).toBe('Visible row');
        expect(getMockNotices()).toEqual([INCOMPLETE_BASE_MESSAGE]);
    });

    it('uses the plain rows when one group has no rows to read', async () => {
        const content = createContent('<div class="bases-embed"></div>');
        const entries = ['One', 'Two'].map((basename) => ({ file: { basename }, getValue: () => null }));

        await replaceViewEmbeds(app as never, content, createBase(content, {
            properties: ['file.name'], data: entries, groupedData: [{ entries: [entries[0]] }, { key: null }]
        }) as never, 'Note.md');

        expect(content.querySelectorAll('tbody tr')).toHaveLength(2);
    });

    it('prints the table and warns when a value cannot be read', async () => {
        const content = createContent('<div class="bases-embed"></div>');
        const getValue = () => {
            throw new Error('Unreadable');
        };

        await replaceViewEmbeds(app as never, content, createBase(content, { properties: ['file.name'], data: [{ getValue }] }) as never, 'Note.md');

        expect(content.querySelectorAll('tbody tr')).toHaveLength(1);
        expect(getMockNotices()).toEqual([INCOMPLETE_BASE_MESSAGE]);
    });

    it('finds an embedded PDF from the note that contains it', async () => {
        const getFirstLinkpathDest = vi.fn(() => pdf);
        const content = createContent('<div data-obsidian-print-source-path="B/Child.md"><span class="pdf-embed" src="Doc.pdf"></span></div>');

        await replaceViewEmbeds({ metadataCache: { getFirstLinkpathDest } } as never, content, {} as never, 'A/Parent.md');

        expect(getFirstLinkpathDest).toHaveBeenCalledWith('Doc.pdf', 'B/Child.md');
    });

    it('does not warn about an empty base', async () => {
        const content = createContent('<div class="bases-embed"><div>No results</div></div>');
        await replaceViewEmbeds(app as never, content, createBase(content, { properties: [], data: [] }) as never, 'Note.md');
        expect(getMockNotices()).toEqual([]);
    });
});
