import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    openDesktopPrintDocument,
    populateDesktopPrintDocument
} from '../src/utils/desktopPrintDocument';

describe('populateDesktopPrintDocument', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('creates a script-free printable clone with local styles', () => {
        class TestStyleSheet {
            cssText = '';

            replaceSync(cssText: string): void {
                this.cssText = cssText;
            }
        }

        vi.stubGlobal('CSSStyleSheet', TestStyleSheet);

        const printDocument = document.implementation.createHTMLDocument('Print');
        Object.defineProperty(printDocument.head, 'createEl', {
            configurable: true,
            value: undefined
        });
        Object.defineProperty(printDocument, 'adoptedStyleSheets', {
            configurable: true,
            value: [],
            writable: true
        });

        const content = document.createElement('div');
        content.textContent = 'Printable text';
        content.appendChild(document.createElement('script'));

        populateDesktopPrintDocument(
            printDocument,
            'Report',
            content,
            'body { color: black; }',
            ['invoice'],
            false
        );

        expect(printDocument.title).toBe('Report');
        expect(printDocument.body.classList).toContain('obsidian-print');
        expect(printDocument.body.classList).toContain('invoice');
        expect(printDocument.body.textContent).toContain('Printable text');
        expect(printDocument.querySelector('script')).toBeNull();
        expect(printDocument.querySelector('meta')?.getAttribute('charset')).toBe('utf-8');
        expect(printDocument.adoptedStyleSheets).toHaveLength(1);
        expect((printDocument.adoptedStyleSheets[0] as unknown as TestStyleSheet).cssText)
            .toBe('body { color: black; }');
    });

    it('keeps the text after a script and an entered field', () => {
        const printDocument = document.implementation.createHTMLDocument('Print');
        const content = document.createElement('div');
        content.innerHTML = '<script type="application/json">{}</script><textarea>OK</textarea><p>Important text</p>';

        populateDesktopPrintDocument(printDocument, 'Report', content, '');

        expect(printDocument.querySelector('p')?.textContent).toBe('Important text');
        expect(printDocument.querySelector('textarea')?.value).toBe('OK');
        expect(printDocument.querySelector('script')).toBeNull();
    });

    it('waits for images before printing and reports the ones that fail', async () => {
        vi.stubGlobal('CSSStyleSheet', class { replaceSync(): void {} });
        const content = document.createElement('div');
        content.innerHTML = '<img src="https://example.com/a.png" loading="lazy">';
        const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);

        const printing = openDesktopPrintDocument('Report', content, '');
        const frame = document.querySelector<HTMLIFrameElement>('.obsidian-print-frame')!;
        const print = vi.fn();
        frame.contentWindow!.print = print;
        const image = frame.contentDocument!.querySelector('img')!;
        expect(image.getAttribute('loading')).toBe('eager');
        await Promise.resolve();
        expect(print).not.toHaveBeenCalled();

        complete.mockReturnValue(true);
        image.dispatchEvent(new Event('error'));
        await printing;

        expect(print).toHaveBeenCalledOnce();
        expect((globalThis as { __obsidianMockNotices?: string[] }).__obsidianMockNotices)
            .toContain('1 image could not be loaded for printing.');
        frame.contentWindow!.dispatchEvent(new Event('afterprint'));
        complete.mockRestore();
    });

    it('keeps the print frame while the print window stays open', async () => {
        vi.stubGlobal('CSSStyleSheet', class { replaceSync(): void {} });
        vi.useFakeTimers();
        const printing = openDesktopPrintDocument('Report', document.createElement('div'), '');
        document.querySelector<HTMLIFrameElement>('.obsidian-print-frame')!.contentWindow!.print = vi.fn();
        await printing;

        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
        vi.useRealTimers();
        expect(document.querySelectorAll('.obsidian-print-frame')).toHaveLength(1);

        const next = openDesktopPrintDocument('Next', document.createElement('div'), '');
        const frames = document.querySelectorAll<HTMLIFrameElement>('.obsidian-print-frame');
        expect(frames).toHaveLength(1);
        frames[0].contentWindow!.print = vi.fn();
        await next;
        frames[0].contentWindow!.dispatchEvent(new Event('afterprint'));
        expect(document.querySelector('.obsidian-print-frame')).toBeNull();
    });

    it('removes the print frame when document creation fails', async () => {
        const content = document.createElement('div');
        vi.spyOn(content, 'cloneNode').mockImplementation(() => {
            throw new Error('Could not clone content');
        });

        await expect(openDesktopPrintDocument(
            'Report',
            content,
            ''
        )).rejects.toThrow('Could not clone content');

        expect(document.querySelector('.obsidian-print-frame')).toBeNull();
    });
});
