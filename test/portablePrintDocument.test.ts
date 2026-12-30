import { afterEach, describe, expect, it, vi } from 'vitest';
import * as obsidian from 'obsidian';
import { TFile } from 'obsidian';
import { createPortablePrintDocument } from '../src/utils/portablePrintDocument';

function createImage(path: string) {
    return Object.assign(new TFile(), { path, extension: 'png' });
}

describe('createPortablePrintDocument', () => {
    afterEach(() => vi.restoreAllMocks());

    it('takes an image from the embedded note, not from a file with the same name', async () => {
        const app = {
            vault: { readBinary: async (file: TFile) => new TextEncoder().encode(file.path).buffer },
            metadataCache: {
                getFirstLinkpathDest: (link: string, source: string) => createImage(`${source.split('/')[0]}/${link}`)
            }
        };
        const content = document.createElement('div');
        content.setAttribute('data-obsidian-print-source-path', 'A/Parent.md');
        content.innerHTML = '<div class="internal-embed markdown-embed" src="Child" data-obsidian-print-source-path="B/Child.md"><span class="internal-embed" src="photo.png"><img src="app://x/B/photo.png"></span></div>';

        const { html, failedImageCount } = await createPortablePrintDocument(app as never, 'Parent', content, '');

        expect(failedImageCount).toBe(0);
        expect(html).toContain(btoa('B/photo.png'));
    });

    it('places remote images in the document and counts the ones that fail', async () => {
        vi.spyOn(obsidian, 'requestUrl').mockImplementation((async (url: string) => {
            if (url.includes('bad')) {
                throw new Error('Not found');
            }
            return { headers: { 'Content-Type': 'image/png; x=1' }, arrayBuffer: new TextEncoder().encode('ok').buffer };
        }) as never);
        const content = document.createElement('div');
        content.innerHTML = '<img src="https://example.com/a.png"><img src="//example.com/bad.png">';

        const { html, failedImageCount } = await createPortablePrintDocument({} as never, 'Note', content, '', [], true, true);

        expect(html).toContain(`data:image/png;base64,${btoa('ok')}`);
        expect(html).toContain('https://example.com/bad.png');
        expect(failedImageCount).toBe(1);
    });

    it('keeps checked boxes and reports drawings that cannot be copied', async () => {
        const notices = ((globalThis as { __obsidianMockNotices?: string[] }).__obsidianMockNotices ??= []);
        notices.length = 0;
        vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:,');
        const content = document.createElement('div');
        content.innerHTML = '<input type="checkbox"><canvas width="5" height="5"></canvas>';
        content.querySelector('input')!.checked = true;

        const { html } = await createPortablePrintDocument({} as never, 'Note', content, '');

        expect(new DOMParser().parseFromString(html, 'text/html').querySelector('input')!.checked).toBe(true);
        expect(html).toContain('[Drawing could not be printed]');
        expect(notices).toEqual(['1 drawing could not be printed.']);
    });

    it('keeps an embedded note inside its container when the page is read back', async () => {
        const content = document.createElement('div');
        const paragraph = content.appendChild(document.createElement('p'));
        paragraph.dir = 'auto';
        const embed = paragraph.appendChild(document.createElement('span'));
        embed.className = 'markdown-embed';
        const inner = embed.appendChild(document.createElement('div'));
        inner.appendChild(document.createElement('p')).textContent = 'Embedded text';

        const { html } = await createPortablePrintDocument({} as never, 'Note', content, '');

        const page = new DOMParser().parseFromString(html, 'text/html');
        expect(page.querySelector('.markdown-embed')!.textContent).toBe('Embedded text');
        expect(page.querySelector('.obsidian-print-paragraph')!.getAttribute('dir')).toBe('auto');
        expect(page.querySelectorAll('p')).toHaveLength(1);
    });
});
