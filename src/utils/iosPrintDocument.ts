import { App, Modal, Notice, TFile } from 'obsidian';
import {
    createPortablePrintDocument,
    showPortableImageWarning
} from './portablePrintDocument';
import { createIosPdfDocument } from './iosPdfDocument';
import { assertPrintingAllowed } from './printLifecycle';
import { withReadTimeout } from './withTimeout';

let openModal: Modal | null = null;

/** Prepare a PDF, then share it from a fresh tap required by iOS. */
export async function openIosPrintDocument(
    app: App,
    title: string,
    content: HTMLElement,
    cssText: string,
    bodyClasses: string[] = [],
    includeAppClasses = true
): Promise<void> {
    let failedImageCount = 0;
    let pdfData: ArrayBuffer;

    try {
        const portableDocument = await createPortablePrintDocument(
            app,
            title,
            content,
            cssText,
            bodyClasses,
            includeAppClasses,
            true
        );
        const pdfDocument = await createIosPdfDocument(portableDocument.html);
        failedImageCount = Math.max(portableDocument.failedImageCount, pdfDocument.failedImageCount);
        pdfData = pdfDocument.data;
    } catch (error) {
        console.error('Could not create the iOS print PDF:', error);
        new Notice('Could not create the printable PDF.');
        return;
    }

    assertPrintingAllowed();
    showPortableImageWarning(failedImageCount);
    sharePdf(app, title, pdfData);
}

export async function openIosPdfFile(app: App, file: TFile): Promise<void> {
    const data = await withReadTimeout(app.vault.readBinary(file));
    sharePdf(app, file.basename, data);
}

export function closeIosPrintModal(): void {
    openModal?.close();
}

function sharePdf(app: App, title: string, data: ArrayBuffer): void {
    assertPrintingAllowed();
    const file = new File([data], createPrintFileName(title), {
        type: 'application/pdf'
    });

    if (!canShareFile(file)) {
        new Notice('This device cannot share the print PDF.');
        return;
    }

    openModal = new IosPrintModal(app, file);
    openModal.open();
}

class IosPrintModal extends Modal {
    private readonly file: File;

    constructor(app: App, file: File) {
        super(app);
        this.file = file;
    }

    onClose(): void {
        openModal = null;
    }

    onOpen(): void {
        this.contentEl.addClass('obsidian-print-ios-content');
        this.setTitle('Ready to print');
        this.contentEl.createEl('p', {
            text: 'Open the iOS share sheet, then select print.'
        });

        const shareButton = this.contentEl.createEl('button', {
            text: 'Continue to print'
        });
        shareButton.addClass('mod-cta');
        shareButton.addClass('obsidian-print-ios-button');
        shareButton.addEventListener('click', () => {
            let shareResult: Promise<void>;

            try {
                // This call must stay synchronous with the tap. iOS consumes the user activation here.
                shareResult = navigator.share({ files: [this.file] });
            } catch (error) {
                handleShareError(error);
                return;
            }

            shareButton.disabled = true;
            void shareResult.then(() => {
                this.close();
            }).catch((error: unknown) => {
                shareButton.disabled = false;
                handleShareError(error);
            });
        });
    }
}

function canShareFile(file: File): boolean {
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
        return false;
    }

    try {
        return navigator.canShare({ files: [file] });
    } catch {
        return false;
    }
}

function handleShareError(error: unknown): void {
    if (isAbortError(error)) {
        return;
    }

    console.error('Could not open the iOS share sheet:', error);
    new Notice('Could not open the iOS share sheet. Try again.');
}

function isAbortError(error: unknown): boolean {
    return typeof error === 'object'
        && error !== null
        && 'name' in error
        && error.name === 'AbortError';
}

function createPrintFileName(title: string): string {
    const safeTitle = replaceControlCharacters(title)
        .replace(/[\\/:*?"<>|]/g, '-')
        .trim()
        .replace(/[. ]+$/, '')
        .slice(0, 100);

    return `${safeTitle || 'Obsidian print'}.pdf`;
}

function replaceControlCharacters(value: string): string {
    return Array.from(value, (character) => (
        character.charCodeAt(0) <= 0x1f ? '-' : character
    )).join('');
}
