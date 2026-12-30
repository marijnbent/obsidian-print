import { App, Notice, requestUrl, TFile, arrayBufferToBase64 } from 'obsidian';
import { createStandalonePrintHtml } from './runtimePrintStyles';
import { syncPrintableCloneState } from './syncPrintableClone';
import { withReadTimeout, withTimeout } from './withTimeout';

const BLOCK_SELECTOR = 'address, article, aside, blockquote, details, div, dl, fieldset, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, main, nav, ol, p, pre, section, table, ul';
export const SOURCE_PATH_ATTRIBUTE = 'data-obsidian-print-source-path';
const REMOTE_IMAGE_TIMEOUT_MS = 10000;

const IMAGE_MIME_TYPES: Record<string, string> = {
    avif: 'image/avif',
    bmp: 'image/bmp',
    gif: 'image/gif',
    ico: 'image/x-icon',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    svg: 'image/svg+xml',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    webp: 'image/webp'
};

export interface PortablePrintDocument {
    html: string;
    failedImageCount: number;
}

/** Build a self-contained print document that can leave the Obsidian WebView. */
export async function createPortablePrintDocument(
    app: App,
    title: string,
    content: HTMLElement,
    cssText: string,
    bodyClasses: string[] = [],
    includeAppClasses = true,
    inlineRemoteImages = false
): Promise<PortablePrintDocument> {
    const portableContent = content.cloneNode(true) as HTMLElement;
    syncPrintableCloneState(content, portableContent);
    replaceBlockParagraphs(portableContent);
    let failedImageCount = await inlineLocalImages(portableContent, app);
    if (inlineRemoteImages) {
        failedImageCount += await inlineRemoteImageData(portableContent);
    }

    return {
        html: createStandalonePrintHtml(
            portableContent,
            cssText,
            title,
            bodyClasses,
            includeAppClasses
        ),
        failedImageCount
    };
}

function replaceBlockParagraphs(content: HTMLElement): void {
    Array.from(content.querySelectorAll('p')).reverse().forEach((paragraph) => {
        if (!paragraph.querySelector(BLOCK_SELECTOR)) {
            return;
        }

        const block = createDiv();
        Array.from(paragraph.attributes).forEach((attribute) => block.setAttribute(attribute.name, attribute.value));
        block.classList.add('obsidian-print-paragraph');
        block.append(...Array.from(paragraph.childNodes));
        paragraph.replaceWith(block);
    });
}

export function showPortableImageWarning(failedImageCount: number): void {
    if (failedImageCount === 0) {
        return;
    }

    const imageLabel = failedImageCount === 1 ? 'image' : 'images';
    new Notice(`${failedImageCount} ${imageLabel} could not be included in the printable document.`);
}

async function inlineLocalImages(content: HTMLElement, app: App): Promise<number> {
    let failedImageCount = 0;

    for (const image of Array.from(content.querySelectorAll<HTMLImageElement>('img'))) {
        const renderedSource = image.getAttribute('src') ?? '';
        if (renderedSource.startsWith('//')) {
            image.setAttribute('src', `https:${renderedSource}`);
        }
        if (isPortableImageSource(renderedSource)) {
            continue;
        }

        const sourceContainer = image.closest<HTMLElement>(`[${SOURCE_PATH_ATTRIBUTE}]`);
        const sourcePath = sourceContainer?.getAttribute(SOURCE_PATH_ATTRIBUTE) ?? '';
        const embedPath = image.closest<HTMLElement>('.internal-embed[src]')?.getAttribute('src');
        const imageFile = resolveImageFile(app, embedPath, sourcePath);
        const mimeType = imageFile ? IMAGE_MIME_TYPES[imageFile.extension.toLowerCase()] : undefined;

        if (!imageFile || !mimeType) {
            failedImageCount++;
            continue;
        }

        try {
            const data = await withReadTimeout(app.vault.readBinary(imageFile));
            image.src = `data:${mimeType};base64,${arrayBufferToBase64(data)}`;
            image.removeAttribute('srcset');
        } catch {
            failedImageCount++;
        }
    }

    return failedImageCount;
}

async function inlineRemoteImageData(content: HTMLElement): Promise<number> {
    const images = Array.from(content.querySelectorAll<HTMLImageElement>('img'))
        .filter((image) => /^https?:/i.test(image.getAttribute('src') ?? ''));
    const results = await Promise.all(images.map(async (image) => {
        try {
            const response = await withTimeout(
                requestUrl(image.src),
                REMOTE_IMAGE_TIMEOUT_MS,
                'Loading the image took too long.'
            );
            const mimeType = getHeader(response.headers, 'content-type')?.split(';')[0].trim() ?? '';
            if (!mimeType.startsWith('image/')) {
                return false;
            }
            image.src = `data:${mimeType};base64,${arrayBufferToBase64(response.arrayBuffer)}`;
            image.removeAttribute('srcset');
            return true;
        } catch {
            return false;
        }
    }));

    return results.filter((isInlined) => !isInlined).length;
}

function getHeader(headers: Record<string, string>, name: string): string | undefined {
    return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}

function resolveImageFile(app: App, embedPath: string | null | undefined, sourcePath: string): TFile | null {
    if (embedPath && sourcePath) {
        return app.metadataCache.getFirstLinkpathDest(embedPath, sourcePath);
    }

    if (!sourcePath) {
        return null;
    }

    const sourceFile = app.vault.getAbstractFileByPath(sourcePath);
    return sourceFile instanceof TFile ? sourceFile : null;
}

function isPortableImageSource(source: string): boolean {
    return /^(?:data:|https?:|\/\/)/i.test(source);
}
