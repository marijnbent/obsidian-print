import { Notice } from 'obsidian';
import { waitForDocumentAssets } from './documentAssets';
import { assertPrintingAllowed } from './printLifecycle';
import { applyRuntimePrintClasses } from './runtimePrintStyles';
import { syncPrintableCloneState } from './syncPrintableClone';

const TITLE_RESTORE_TIMEOUT_MS = 1000;

/** Print through a local iframe without loading or injecting script elements. */
export async function openDesktopPrintDocument(
    title: string,
    content: HTMLElement,
    cssText: string,
    bodyClasses: string[] = [],
    includeAppClasses = true
): Promise<void> {
    removeDesktopPrintFrames();

    const frame = createEl('iframe');
    frame.addClass('obsidian-print-frame');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('title', 'Print document');
    frame.tabIndex = -1;
    document.body.appendChild(frame);

    const previousTitle = document.title;
    let restoreTimer = 0;
    let cleanedUp = false;

    const restoreTitle = () => {
        document.title = previousTitle;
        window.clearTimeout(restoreTimer);
    };
    const cleanup = () => {
        if (cleanedUp) {
            return;
        }

        cleanedUp = true;
        restoreTitle();
        frame.remove();
    };

    try {
        const frameDocument = frame.contentDocument;
        const frameWindow = frame.contentWindow;
        if (!frameDocument || !frameWindow) {
            throw new Error('Could not create the print document.');
        }

        populateDesktopPrintDocument(
            frameDocument,
            title,
            content,
            cssText,
            bodyClasses,
            includeAppClasses
        );

        const failedImageCount = await waitForDocumentAssets(frameDocument);
        assertPrintingAllowed();
        if (failedImageCount > 0) {
            new Notice(`${failedImageCount} ${failedImageCount === 1 ? 'image' : 'images'} could not be loaded for printing.`);
        }

        frameWindow.addEventListener('afterprint', cleanup, { once: true });
        document.title = title;
        restoreTimer = window.setTimeout(restoreTitle, TITLE_RESTORE_TIMEOUT_MS);
        frameWindow.print();
    } catch (error) {
        cleanup();
        throw error;
    }
}

export function removeDesktopPrintFrames(): void {
    document.querySelectorAll('.obsidian-print-frame').forEach((frame) => frame.remove());
}

export function populateDesktopPrintDocument(
    doc: Document,
    title: string,
    content: HTMLElement,
    cssText: string,
    bodyClasses: string[] = [],
    includeAppClasses = true
): void {
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.title = title;
    const charsetMeta = createEl('meta', { attr: { charset: 'utf-8' } });
    doc.head.appendChild(charsetMeta);

    if (cssText) {
        const StyleSheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet;
        const stylesheet = new StyleSheet();
        stylesheet.replaceSync(cssText);
        doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, stylesheet];
    }

    applyRuntimePrintClasses(doc, includeAppClasses);
    if (bodyClasses.length > 0) {
        doc.body.classList.add(...bodyClasses);
    }

    const clonedContent = content.cloneNode(true) as HTMLElement;
    syncPrintableCloneState(content, clonedContent);
    clonedContent.querySelectorAll('script').forEach((element) => element.remove());
    clonedContent.querySelectorAll('img').forEach((image) => image.setAttribute('loading', 'eager'));
    doc.body.appendChild(clonedContent);
}
