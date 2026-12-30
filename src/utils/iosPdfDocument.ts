import html2canvas from 'html2canvas-pro';
import { PDFDocument } from 'pdf-lib';
import { waitForDocumentAssets } from './documentAssets';
import { withTimeout } from './withTimeout';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PAGE_MARGIN_MM = 12;
const CSS_PIXELS_PER_MM = 96 / 25.4;
const PDF_POINTS_PER_MM = 72 / 25.4;
const PAGE_CONTENT_WIDTH_PX = Math.round((A4_WIDTH_MM - (PAGE_MARGIN_MM * 2)) * CSS_PIXELS_PER_MM);
const PAGE_CONTENT_HEIGHT_PX = Math.round((A4_HEIGHT_MM - (PAGE_MARGIN_MM * 2)) * CSS_PIXELS_PER_MM);
const PAGE_MARGIN_PT = PAGE_MARGIN_MM * PDF_POINTS_PER_MM;
const RENDER_SCALE = 1.5;
const ASSET_TIMEOUT_MS = 10000;
const POSITION_TOLERANCE_PX = 1;
const PAGE_EDGE_SAFETY_PX = 72;
const PAGE_START_SPACE_PX = 24;
const MAX_PDF_PAGES = 1000;
const CAPTURE_TIMEOUT_MS = 60000;
const MIN_IMAGE_CACHE_SIZE = 100;
const MAX_IMAGE_CACHE_SIZE = 10000;

const UNSUPPORTED_STYLES: { property: string; pattern: RegExp; replacement: Record<string, string> }[] = [
    { property: 'clip-path', pattern: /^[a-z]+-box\b|\s[a-z]+-box$/, replacement: { 'clip-path': 'none' } },
    { property: 'rotate', pattern: /\s/, replacement: { rotate: 'none' } },
    { property: 'font-style', pattern: /\s/, replacement: { 'font-style': 'italic' } },
    { property: 'font-variant-ligatures', pattern: /\s/, replacement: { 'font-variant-ligatures': 'normal' } },
    { property: 'text-transform', pattern: /\s/, replacement: { 'text-transform': 'none' } },
    { property: '-webkit-background-clip', pattern: /\btext\b/, replacement: { background: 'none', color: 'inherit' } }
];

const AVOID_PAGE_BREAK_SELECTOR = [
    '.callout',
    '.mermaid',
    '.obsidian-print-frontmatter',
    '.obsidian-print-frontmatter-properties',
    'pre',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'table',
    'figure',
    'svg',
    'canvas',
    'img',
    'p'
].join(',');

export interface IosPdfDocument {
    data: ArrayBuffer;
    failedImageCount: number;
}

export interface PageBreakBlock {
    top: number;
    bottom: number;
}

interface PositionedPageBreakBlock extends PageBreakBlock {
    element: HTMLElement;
}

export interface PdfPageSlice {
    y: number;
    height: number;
}

/** Render the portable print document as bounded page images in an A4 PDF. */
export async function createIosPdfDocument(html: string): Promise<IosPdfDocument> {
    const frame = createRenderFrame();

    try {
        const frameDocument = frame.contentDocument;
        if (!frameDocument) {
            throw new Error('Could not create the PDF render document.');
        }

        const captureCss = writeRenderDocument(frameDocument, html);
        applyCaptureCss(frameDocument, captureCss);
        const failedImageCount = await waitForDocumentAssets(frameDocument);
        await waitForLayout();

        const root = frameDocument.body;
        addPageBreakSpacers(root);
        await waitForLayout();

        const totalHeight = getDocumentHeight(root);
        const pageSlices = computePdfPageSlices(
            totalHeight,
            PAGE_CONTENT_HEIGHT_PX,
            [],
            []
        );

        return {
            data: await renderPageSlices(root, pageSlices, captureCss),
            failedImageCount
        };
    } finally {
        frame.remove();
    }
}

export function computePdfPageSlices(
    totalHeight: number,
    pageHeight: number,
    forcedBreaks: number[],
    avoidBlocks: PageBreakBlock[]
): PdfPageSlice[] {
    const documentHeight = Math.max(1, Math.ceil(totalHeight));
    const safePageHeight = Math.max(1, Math.round(pageHeight));
    const sortedForcedBreaks = Array.from(new Set(
        forcedBreaks
            .map((position) => Math.round(position))
            .filter((position) => position > 0 && position < documentHeight)
    )).sort((left, right) => left - right);
    const normalizedAvoidBlocks = avoidBlocks
        .map((block) => ({
            top: Math.round(block.top),
            bottom: Math.round(block.bottom)
        }))
        .filter((block) => block.bottom > block.top)
        .sort((left, right) => left.top - right.top);
    const slices: PdfPageSlice[] = [];
    let pageStart = 0;

    while (pageStart < documentHeight) {
        const naturalPageEnd = Math.min(pageStart + safePageHeight, documentHeight);
        let pageEnd = findPageEnd(
            pageStart,
            naturalPageEnd,
            documentHeight,
            safePageHeight,
            sortedForcedBreaks,
            normalizedAvoidBlocks
        );

        if (pageEnd <= pageStart + POSITION_TOLERANCE_PX) {
            pageEnd = naturalPageEnd;
        }

        slices.push({
            y: pageStart,
            height: pageEnd - pageStart
        });
        pageStart = pageEnd;
    }

    return slices;
}

function findPageEnd(
    pageStart: number,
    naturalPageEnd: number,
    documentHeight: number,
    pageHeight: number,
    forcedBreaks: number[],
    avoidBlocks: PageBreakBlock[]
): number {
    const forcedBreak = forcedBreaks.find((position) => (
        position > pageStart + POSITION_TOLERANCE_PX
        && position < naturalPageEnd - POSITION_TOLERANCE_PX
    ));

    if (forcedBreak !== undefined) {
        return forcedBreak;
    }

    if (naturalPageEnd >= documentHeight) {
        return naturalPageEnd;
    }

    const crossingBlock = avoidBlocks.find((block) => {
        const blockHeight = block.bottom - block.top;
        return block.top > pageStart + POSITION_TOLERANCE_PX
            && block.top < naturalPageEnd - POSITION_TOLERANCE_PX
            && block.bottom > naturalPageEnd - getPageEdgeSafety(pageHeight)
            && blockHeight <= getMovableBlockHeight(pageHeight);
    });

    return crossingBlock?.top ?? naturalPageEnd;
}

function getMovableBlockHeight(pageHeight: number): number {
    return pageHeight - getPageStartSpace(pageHeight) - getPageEdgeSafety(pageHeight);
}

function getPageStartSpace(pageHeight: number): number {
    return PAGE_START_SPACE_PX * (pageHeight / PAGE_CONTENT_HEIGHT_PX);
}

function getPageEdgeSafety(pageHeight: number): number {
    return PAGE_EDGE_SAFETY_PX * (pageHeight / PAGE_CONTENT_HEIGHT_PX);
}

function createRenderFrame(): HTMLIFrameElement {
    const frame = createEl('iframe');
    frame.addClass('obsidian-print-render-frame');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.setCssStyles({
        width: `${PAGE_CONTENT_WIDTH_PX}px`,
        height: `${PAGE_CONTENT_HEIGHT_PX}px`
    });
    document.body.appendChild(frame);
    return frame;
}

function writeRenderDocument(doc: Document, html: string): string {
    const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
    parsedDocument.querySelectorAll('script').forEach((script) => script.remove());
    const captureCss = extractCaptureCss(parsedDocument);

    const importedHtml = doc.importNode(parsedDocument.documentElement, true);
    doc.replaceChild(importedHtml, doc.documentElement);
    return captureCss;
}

function extractCaptureCss(doc: Document): string {
    const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="data:text/css"]'));
    const stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(links
        .map((link) => decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1)))
        .join('\n'));
    links.forEach((link) => link.remove());

    const rules = Array.from(stylesheet.cssRules).flatMap((rule) => (
        rule instanceof CSSMediaRule && /\bprint\b/i.test(rule.conditionText)
            ? Array.from(rule.cssRules, (nestedRule) => nestedRule.cssText)
            : [rule.cssText]
    ));

    return `
${rules.join('\n')}
html,
body {
    width: ${PAGE_CONTENT_WIDTH_PX}px !important;
    min-width: ${PAGE_CONTENT_WIDTH_PX}px !important;
    max-width: ${PAGE_CONTENT_WIDTH_PX}px !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: visible !important;
    background: #fff !important;
}
*,
*::before,
*::after {
    animation: none !important;
    transition: none !important;
}
`;
}

function applyCaptureCss(doc: Document, cssText: string): void {
    const StyleSheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet;
    const stylesheet = new StyleSheet();
    stylesheet.replaceSync(cssText);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, stylesheet];
}

async function waitForLayout(): Promise<void> {
    await Promise.race([
        new Promise<void>((resolve) => {
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => resolve());
            });
        }),
        new Promise<void>((resolve) => window.setTimeout(resolve, 100))
    ]);
}

function getDocumentHeight(root: HTMLElement): number {
    return Math.max(
        root.scrollHeight,
        root.offsetHeight,
        root.ownerDocument.documentElement.scrollHeight
    );
}

export function addPageBreakSpacers(root: HTMLElement): void {
    const forcedBreakElements = Array.from(root.querySelectorAll<HTMLElement>('*'))
        .filter((element) => {
            const styles = element.ownerDocument.defaultView?.getComputedStyle(element);
            const breakBefore = styles?.breakBefore ?? '';
            return /^(?:always|page|left|right)$/i.test(breakBefore);
        });
    const avoidBreakElements = Array.from(
        root.querySelectorAll<HTMLElement>(AVOID_PAGE_BREAK_SELECTOR)
    );
    const handledForcedBreaks = new Set<HTMLElement>();
    let pageStart = 0;

    for (let page = 0; page < MAX_PDF_PAGES; page++) {
        const documentHeight = getDocumentHeight(root);
        const naturalPageEnd = pageStart + PAGE_CONTENT_HEIGHT_PX;

        const forcedBreaks = positionElements(
            root,
            forcedBreakElements.filter((element) => !handledForcedBreaks.has(element))
        );
        const avoidBlocks = positionElements(root, avoidBreakElements);
        const pageEnd = findPageEnd(
            pageStart,
            naturalPageEnd,
            documentHeight,
            PAGE_CONTENT_HEIGHT_PX,
            forcedBreaks.map((block) => block.top),
            avoidBlocks
        );

        if (pageEnd < naturalPageEnd - POSITION_TOLERANCE_PX) {
            const target = [...forcedBreaks, ...avoidBlocks]
                .find((block) => Math.abs(block.top - pageEnd) <= POSITION_TOLERANCE_PX);

            if (target) {
                addSpaceBeforeElement(root, target.element, naturalPageEnd);
                if (forcedBreaks.includes(target)) {
                    handledForcedBreaks.add(target.element);
                }
            }
        } else if (naturalPageEnd >= documentHeight) {
            return;
        }

        pageStart = naturalPageEnd;
    }

    throw new Error(`The PDF is longer than ${MAX_PDF_PAGES} pages.`);
}

function positionElements(
    root: HTMLElement,
    elements: HTMLElement[]
): PositionedPageBreakBlock[] {
    const rootTop = root.getBoundingClientRect().top;

    return elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
            element,
            top: rect.top - rootTop,
            bottom: rect.bottom - rootTop
        };
    });
}

function addSpaceBeforeElement(
    root: HTMLElement,
    element: HTMLElement,
    pageEnd: number
): void {
    const rootTop = root.getBoundingClientRect().top;
    const elementTop = element.getBoundingClientRect().top - rootTop;
    const spacer = createDiv();
    let spacerHeight = pageEnd + PAGE_START_SPACE_PX - elementTop;

    spacer.setAttribute('aria-hidden', 'true');
    spacer.addClass('obsidian-print-pdf-page-break-spacer');
    setSpacerHeight(spacer, spacerHeight);
    element.before(spacer);

    const movedElementTop = element.getBoundingClientRect().top - rootTop;
    if (movedElementTop < pageEnd + PAGE_START_SPACE_PX - POSITION_TOLERANCE_PX) {
        spacerHeight += pageEnd + PAGE_START_SPACE_PX - movedElementTop;
        setSpacerHeight(spacer, spacerHeight);
    }
}

function setSpacerHeight(spacer: HTMLElement, height: number): void {
    const cssHeight = `${Math.max(0, height)}px`;
    spacer.style.setProperty('height', cssHeight, 'important');
    spacer.style.setProperty('min-height', cssHeight, 'important');
}

async function renderPageSlices(
    root: HTMLElement,
    slices: PdfPageSlice[],
    captureCss: string
): Promise<ArrayBuffer> {
    const pdf = await PDFDocument.create();
    const pageWidth = A4_WIDTH_MM * PDF_POINTS_PER_MM;
    const pageHeight = A4_HEIGHT_MM * PDF_POINTS_PER_MM;
    const imageWidth = pageWidth - (PAGE_MARGIN_PT * 2);
    const imageMaxHeight = pageHeight - (PAGE_MARGIN_PT * 2);

    const maxCacheSize = getImageCacheSize(root);

    for (const slice of slices) {
        const canvas = await withTimeout(html2canvas(root, {
            canvas: createPageCanvas(slice.height),
            x: 0,
            y: slice.y,
            width: PAGE_CONTENT_WIDTH_PX,
            height: slice.height,
            scale: RENDER_SCALE,
            backgroundColor: '#ffffff',
            useCORS: true,
            allowTaint: false,
            imageTimeout: ASSET_TIMEOUT_MS,
            maxCacheSize,
            logging: false,
            removeContainer: true,
            onclone: (clonedDocument) => {
                applyCaptureCss(clonedDocument, captureCss);
                moveAfterContentToEnd(clonedDocument);
                simplifyUnsupportedStyles(clonedDocument);
            },
            foreignObjectRendering: false,
            scrollX: 0,
            scrollY: 0,
            windowWidth: PAGE_CONTENT_WIDTH_PX,
            windowHeight: PAGE_CONTENT_HEIGHT_PX
        }), CAPTURE_TIMEOUT_MS, 'Creating a PDF page took too long.');

        try {
            const jpegBytes = await canvasToJpeg(canvas);
            const imageHeight = imageMaxHeight * (slice.height / PAGE_CONTENT_HEIGHT_PX);
            const image = await pdf.embedJpg(jpegBytes);
            const page = pdf.addPage([pageWidth, pageHeight]);
            page.drawImage(image, {
                x: PAGE_MARGIN_PT,
                y: pageHeight - PAGE_MARGIN_PT - imageHeight,
                width: imageWidth,
                height: imageHeight
            });
        } finally {
            canvas.width = 1;
            canvas.height = 1;
        }

        await yieldToBrowser();
    }

    const pdfBytes = await pdf.save({ useObjectStreams: true });
    return pdfBytes.slice().buffer;
}

function createPageCanvas(pageHeight: number): HTMLCanvasElement {
    const canvas = createEl('canvas');
    canvas.width = Math.floor(PAGE_CONTENT_WIDTH_PX * RENDER_SCALE);
    canvas.height = Math.floor(pageHeight * RENDER_SCALE);

    const context = canvas.getContext('2d');
    const font = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    if (context && font) {
        Object.defineProperty(context, 'font', {
            get: () => font.get?.call(context) as string,
            set: (value: string) => font.set?.call(context, quoteFontFamilies(value))
        });
    }

    return canvas;
}

export function quoteFontFamilies(font: string): string {
    const [, style, families] = /^(.*?[\d.]+px )(.+)$/.exec(font) ?? [];
    if (!families) {
        return font;
    }

    return style + families.split(', ').map((family) => (
        /^(?:["']|-?[a-z_][\w-]*(?: [a-z_][\w-]*)*$)/i.test(family)
            ? family
            : `"${family.replace(/["\\]/g, '\\$&')}"`
    )).join(', ');
}

export function simplifyUnsupportedStyles(doc: Document): void {
    const view = doc.defaultView;
    if (!view) {
        return;
    }

    doc.querySelectorAll<HTMLElement>('*').forEach((element) => {
        const styles = view.getComputedStyle(element);
        UNSUPPORTED_STYLES.forEach(({ property, pattern, replacement }) => {
            if (pattern.test(styles.getPropertyValue(property))) {
                Object.entries(replacement).forEach(([name, value]) => {
                    element.style.setProperty(name, value, 'important');
                });
                if ('color' in replacement) {
                    element.querySelectorAll<HTMLElement>('html2canvaspseudoelement')
                        .forEach((generated) => generated.style.setProperty('color', replacement.color, 'important'));
                }
            }
        });
    });
}

export function moveAfterContentToEnd(doc: Document): void {
    doc.querySelectorAll('.___html2canvas___pseudoelement_after').forEach((element) => {
        const generated = Array.from(element.children)
            .filter((child) => child.localName === 'html2canvaspseudoelement');
        const after = generated[generated.length - 1];
        if (after) {
            element.appendChild(after);
        }
    });
}

export function getImageCacheSize(root: HTMLElement): number {
    const imageCount = root.querySelectorAll('img, svg').length;
    return Math.min(imageCount + MIN_IMAGE_CACHE_SIZE, MAX_IMAGE_CACHE_SIZE);
}

async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
    const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
            if (result) {
                resolve(result);
            } else {
                reject(new Error('Could not encode a PDF page.'));
            }
        }, 'image/jpeg', 0.92);
    });

    return new Uint8Array(await blob.arrayBuffer());
}

async function yieldToBrowser(): Promise<void> {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}
