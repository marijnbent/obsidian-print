import { App, loadPdfJs, Notice, TFile } from 'obsidian';
import { withTimeout } from './withTimeout';

const PAGE_WIDTH_PX = 1600;
const PDF_TIMEOUT_MS = 30000;
const PDF_TIMEOUT_MESSAGE = 'Reading the PDF took too long.';

interface PdfViewport {
    width: number;
    height: number;
}

interface PdfPage {
    getViewport: (options: { scale: number }) => PdfViewport;
    render: (options: {
        canvasContext: CanvasRenderingContext2D;
        viewport: PdfViewport;
        intent: 'print';
    }) => { promise: Promise<void> };
    cleanup: () => void;
}

interface PdfDocument {
    numPages: number;
    getPage: (pageNumber: number) => Promise<PdfPage>;
}

interface PdfJs {
    getDocument: (options: { data: Uint8Array }) => {
        promise: Promise<PdfDocument>;
        destroy: () => Promise<void>;
    };
}

export async function generatePdfContent(app: App, file: TFile): Promise<HTMLElement | void> {
    const content = createDiv();
    content.className = 'obsidian-print-note obsidian-print-view';

    try {
        content.append(...await renderPdfPages(app, file));
        return content;
    } catch (error) {
        console.error('Could not read the PDF for printing:', error);
        new Notice('Could not read this PDF for printing.');
    }
}

export async function renderPdfPages(app: App, file: TFile, onlyPage?: number): Promise<HTMLImageElement[]> {
    const pdfJs = await withTimeout(loadPdfJs(), PDF_TIMEOUT_MS, PDF_TIMEOUT_MESSAGE) as PdfJs;
    const data = await withTimeout(app.vault.readBinary(file), PDF_TIMEOUT_MS, PDF_TIMEOUT_MESSAGE);
    const task = pdfJs.getDocument({ data: new Uint8Array(data) });

    try {
        const pdf = await withTimeout(task.promise, PDF_TIMEOUT_MS, PDF_TIMEOUT_MESSAGE);
        const images: HTMLImageElement[] = [];
        for (let pageNumber = onlyPage ?? 1; pageNumber <= (onlyPage ?? pdf.numPages); pageNumber++) {
            const image = createEl('img');
            image.className = 'obsidian-print-pdf-page';
            image.alt = `Page ${pageNumber}`;
            image.src = await withTimeout(
                pdf.getPage(pageNumber).then(renderPage),
                PDF_TIMEOUT_MS,
                PDF_TIMEOUT_MESSAGE
            );
            images.push(image);
        }
        return images;
    } finally {
        void task.destroy().catch((error: unknown) => console.error('Could not close the PDF:', error));
    }
}

async function renderPage(page: PdfPage): Promise<string> {
    const scale = PAGE_WIDTH_PX / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale });
    const canvas = createEl('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    const canvasContext = canvas.getContext('2d');
    if (!canvasContext) {
        throw new Error('Could not create a canvas for the PDF page.');
    }

    try {
        await page.render({ canvasContext, viewport, intent: 'print' }).promise;
        const image = canvas.toDataURL('image/jpeg', 0.92);
        if (!image.startsWith('data:image/jpeg')) {
            throw new Error('Could not encode the PDF page.');
        }
        return image;
    } finally {
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
    }
}
