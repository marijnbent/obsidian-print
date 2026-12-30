import { describe, expect, it, vi } from 'vitest';
import {
    addPageBreakSpacers,
    computePdfPageSlices,
    getImageCacheSize,
    moveAfterContentToEnd,
    quoteFontFamilies,
    simplifyUnsupportedStyles
} from '../src/utils/iosPdfDocument';

describe('computePdfPageSlices', () => {
    it('divides a document into bounded pages', () => {
        expect(computePdfPageSlices(2500, 1000, [], [])).toEqual([
            { y: 0, height: 1000 },
            { y: 1000, height: 1000 },
            { y: 2000, height: 500 }
        ]);
    });

    it('starts a new page at an explicit page break', () => {
        expect(computePdfPageSlices(1800, 1000, [600], [])).toEqual([
            { y: 0, height: 600 },
            { y: 600, height: 1000 },
            { y: 1600, height: 200 }
        ]);
    });

    it('moves a fitting block that would cross the page edge', () => {
        expect(computePdfPageSlices(1800, 1000, [], [{
            top: 850,
            bottom: 1150
        }])).toEqual([
            { y: 0, height: 850 },
            { y: 850, height: 950 }
        ]);
    });

    it('keeps a small safety area below blocks near the page edge', () => {
        expect(computePdfPageSlices(1500, 1000, [], [{
            top: 900,
            bottom: 940
        }])).toEqual([
            { y: 0, height: 900 },
            { y: 900, height: 600 }
        ]);
    });

    it('splits a block that is taller than one page', () => {
        expect(computePdfPageSlices(2200, 1000, [], [{
            top: 100,
            bottom: 2100
        }])).toEqual([
            { y: 0, height: 1000 },
            { y: 1000, height: 1000 },
            { y: 2000, height: 200 }
        ]);
    });

    it('splits a near-page-height block that cannot fit with safe page space', () => {
        expect(computePdfPageSlices(1600, 1000, [], [{
            top: 100,
            bottom: 1020
        }])).toEqual([
            { y: 0, height: 1000 },
            { y: 1000, height: 600 }
        ]);
    });
});

describe('addPageBreakSpacers', () => {
    it('honors a forced break when the whole document fits on one page', () => {
        const frame = document.createElement('iframe');
        document.body.append(frame);
        const doc = frame.contentDocument!;
        const root = doc.createElement('div');
        const first = doc.createElement('div');
        const second = doc.createElement('div');
        second.style.breakBefore = 'page';
        root.append(first, second);
        doc.body.append(root);

        const spacerHeight = () => Array.from(root.querySelectorAll<HTMLElement>('.obsidian-print-pdf-page-break-spacer'))
            .reduce((height, spacer) => height + parseFloat(spacer.style.height), 0);
        root.getBoundingClientRect = () => ({ top: 0 } as DOMRect);
        first.getBoundingClientRect = () => ({ top: 0, bottom: 200 } as DOMRect);
        second.getBoundingClientRect = () => {
            const top = 200 + spacerHeight();
            return { top, bottom: top + 200 } as DOMRect;
        };
        Object.defineProperty(root, 'scrollHeight', { get: () => 400 + spacerHeight() });

        addPageBreakSpacers(root);

        expect(second.previousElementSibling?.className).toBe('obsidian-print-pdf-page-break-spacer');
        expect(second.getBoundingClientRect().top).toBeGreaterThan(1000);
        frame.remove();
    });

    it('does not keep moving a near-page-height block', () => {
        const root = document.createElement('div');
        const intro = document.createElement('p');
        const callout = document.createElement('div');
        const footer = document.createElement('p');
        callout.className = 'callout';
        root.append(intro, callout, footer);
        document.body.append(root);

        const getTop = (element: Element): number => {
            let top = 0;
            let current = element.previousElementSibling;
            while (current) {
                top += Number((current as HTMLElement).dataset.testHeight ?? 0);
                current = current.previousElementSibling;
            }
            return top;
        };
        root.dataset.testHeight = '1200';
        intro.dataset.testHeight = '100';
        callout.dataset.testHeight = '1000';
        footer.dataset.testHeight = '100';
        Object.defineProperty(root, 'scrollHeight', { get: () => 1200 });
        Object.defineProperty(root, 'offsetHeight', { get: () => 1200 });
        Object.defineProperty(document.documentElement, 'scrollHeight', { get: () => 1200 });
        root.getBoundingClientRect = () => ({ top: 0 } as DOMRect);
        [intro, callout, footer].forEach((element) => {
            element.getBoundingClientRect = () => {
                const top = getTop(element);
                const height = Number(element.dataset.testHeight);
                return { top, bottom: top + height } as DOMRect;
            };
        });

        expect(() => addPageBreakSpacers(root)).not.toThrow();
        expect(root.children).toHaveLength(3);
    });
});

describe('getImageCacheSize', () => {
    it('keeps every image of a long document', () => {
        const root = document.createElement('div');
        root.append(...Array.from({ length: 250 }, () => document.createElement('img')));
        expect(getImageCacheSize(root)).toBeGreaterThan(250);
    });
});

describe('simplifyUnsupportedStyles', () => {
    it('replaces only the values that stop the PDF capture', () => {
        const values: Record<string, Record<string, string>> = {
            P: { 'clip-path': 'polygon(0px 0px, calc(100% + 2px) 1px) padding-box', rotate: 'x 30deg', 'font-style': 'oblique 15deg', '-webkit-background-clip': 'text' },
            I: { 'clip-path': 'polygon(0px 0px, calc(100% + 2px) 1px)', rotate: '30deg', 'font-style': 'italic' }
        };
        document.body.innerHTML = '<p>a<html2canvaspseudoelement>1</html2canvaspseudoelement></p><i>b</i>';
        const [changed, unchanged] = Array.from(document.body.children) as HTMLElement[];
        const setChanged = vi.spyOn(changed.style, 'setProperty');
        const setUnchanged = vi.spyOn(unchanged.style, 'setProperty');
        vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => ({
            getPropertyValue: (property: string) => values[element.tagName]?.[property] ?? ''
        }) as CSSStyleDeclaration);

        simplifyUnsupportedStyles(document);

        expect(setChanged.mock.calls).toEqual([
            ['clip-path', 'none', 'important'],
            ['rotate', 'none', 'important'],
            ['font-style', 'italic', 'important'],
            ['background', 'none', 'important'],
            ['color', 'inherit', 'important']
        ]);
        expect((changed.firstElementChild as HTMLElement).style.color).toBe('inherit');
        expect(setUnchanged).not.toHaveBeenCalled();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });
});

describe('quoteFontFamilies', () => {
    it('quotes font names that a canvas would reject', () => {
        expect(quoteFontFamilies('normal normal 400 16px ??, Source Sans 3, A.B Sans, Segoe UI, sans-serif'))
            .toBe('normal normal 400 16px "??", "Source Sans 3", "A.B Sans", Segoe UI, sans-serif');
        expect(quoteFontFamilies('normal normal 700 12.5px -apple-system, "Helvetica Neue", Arial'))
            .toBe('normal normal 700 12.5px -apple-system, "Helvetica Neue", Arial');
    });
});

describe('moveAfterContentToEnd', () => {
    it('puts generated content after the text it belongs to', () => {
        const hidden = '___html2canvas___pseudoelement_';
        const generated = (text: string) => `<html2canvaspseudoelement class="${hidden}before ${hidden}after">${text}</html2canvaspseudoelement>`;
        const doc = document.implementation.createHTMLDocument();
        doc.body.innerHTML = `<p class="${hidden}before ${hidden}after">${generated('(')}${generated(')')}3</p>`
            + `<p class="${hidden}after">${generated('!')}Hi</p><p class="${hidden}before">${generated('*')}Item</p>`;

        moveAfterContentToEnd(doc);

        expect(Array.from(doc.querySelectorAll('p'), (element) => element.textContent)).toEqual(['(3)', 'Hi!', '*Item']);
    });
});
