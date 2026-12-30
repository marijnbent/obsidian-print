import { App, Component, Notice, parseLinktext, TFile } from 'obsidian';
import { generateBaseTable, INCOMPLETE_BASE_MESSAGE } from './generateBasePrintContent';
import { renderPdfPages } from './generatePdfContent';
import { SOURCE_PATH_ATTRIBUTE } from './portablePrintDocument';

interface EmbedComponentLike {
    _children?: unknown;
    containerEl?: unknown;
    file?: TFile | null;
}

export async function replaceViewEmbeds(
    app: App,
    content: HTMLElement,
    renderComponent: Component,
    sourcePath: string
): Promise<void> {
    const baseEmbeds = Array.from(content.querySelectorAll<HTMLElement>('.bases-embed'));
    const pdfEmbeds = Array.from(content.querySelectorAll<HTMLElement>('.pdf-embed'));
    if (baseEmbeds.length === 0 && pdfEmbeds.length === 0) {
        return;
    }

    const components = collectEmbedComponents(renderComponent);
    let hasIncompleteBase = false;

    for (const embed of baseEmbeds) {
        const { status, table } = generateBaseTable(app, components.get(embed));
        if (table) {
            embed.replaceChildren(table);
        } else {
            embed.querySelectorAll('.bases-header, .bases-toolbar').forEach((element) => element.remove());
        }
        hasIncompleteBase ||= status !== 'complete' && status !== 'empty';
    }

    if (hasIncompleteBase) {
        new Notice(INCOMPLETE_BASE_MESSAGE);
    }

    for (const embed of pdfEmbeds) {
        const { path, subpath } = parseLinktext(embed.getAttribute('src') ?? '');
        const notePath = embed.closest(`[${SOURCE_PATH_ATTRIBUTE}]`)?.getAttribute(SOURCE_PATH_ATTRIBUTE) ?? sourcePath;
        const file = components.get(embed)?.file
            ?? app.metadataCache.getFirstLinkpathDest(path, notePath);
        const page = Number(/(?:^#|&)page=(\d+)/.exec(subpath)?.[1]);
        embed.removeAttribute('style');
        embed.replaceChildren(await createPdfEmbedContent(app, file, path, page));
    }
}

async function createPdfEmbedContent(
    app: App,
    file: TFile | null,
    path: string,
    page: number
): Promise<HTMLElement> {
    const name = `PDF: ${file?.name ?? path}`;
    if (!(page > 0)) {
        return createSpan({ text: name });
    }

    try {
        if (!file) {
            throw new Error('The embedded PDF does not exist.');
        }

        const [image] = await renderPdfPages(app, file, page);
        return image;
    } catch (error) {
        console.error('Could not render the embedded PDF page:', error);
        new Notice(`Could not print page ${page} of ${file?.name ?? path}.`);
        return createSpan({ text: `${name}, page ${page} (could not be printed)` });
    }
}

function collectEmbedComponents(root: object): Map<HTMLElement, EmbedComponentLike> {
    const components = new Map<HTMLElement, EmbedComponentLike>();
    const pending: EmbedComponentLike[] = [root];

    for (let component = pending.pop(); component; component = pending.pop()) {
        const { containerEl, _children: children } = component;
        if (containerEl instanceof HTMLElement && !components.has(containerEl)) {
            components.set(containerEl, component);
        }
        if (Array.isArray(children)) {
            pending.push(...children.filter(isEmbedComponentLike).reverse());
        }
    }

    return components;
}

function isEmbedComponentLike(value: unknown): value is EmbedComponentLike {
    return typeof value === 'object' && value !== null;
}
