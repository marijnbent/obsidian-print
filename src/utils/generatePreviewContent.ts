import {
    App,
    Component,
    getFrontMatterInfo,
    loadMermaid,
    MarkdownRenderer,
    Notice,
    parseLinktext,
    sanitizeHTMLToDom,
    TFile
} from 'obsidian';
import { createFrontmatterContent } from './frontmatterContent';
import { replaceViewEmbeds } from './replaceViewEmbeds';
import { SOURCE_PATH_ATTRIBUTE } from './portablePrintDocument';
import { createRenderStage, waitForRenderedContent } from './renderedContent';
import { syncPrintableCloneState } from './syncPrintableClone';
import { withReadTimeout, withTimeout } from './withTimeout';

const RENDER_TIMEOUT_MS = 60000;
const MERMAID_TIMEOUT_MS = 10000;

/**
 * Returns the rendered markdown content from either a TFile or a string.
 * 
 * @param input - Either a TFile object or a markdown string to render
 * @param withTitle - Whether to include the title in the rendered output
 * @param app - Obsidian App instance needed for rendering
 * @param selectionSourcePath - Path of the note that contains a markdown string
 * @returns Promise<HTMLElement|void> - The rendered content as an HTML element
 */
export async function generatePreviewContent(
    input: TFile | string,
    withTitle: boolean,
    app: App,
    includeFrontmatter = false,
    selectionSourcePath = ''
): Promise<HTMLElement|void> {
    const content = createDiv();
    content.addClass(
        'obsidian-print-note',
        'markdown-rendered'
    );

    const renderComponent = new Component();
    renderComponent.load();
    const stage = createRenderStage(content);

    try {
        const frontmatterContent = includeFrontmatter && input instanceof TFile
            ? createFrontmatterContent(input, app)
            : null;
        if (frontmatterContent) {
            content.appendChild(frontmatterContent);
        }

        // Get the markdown content based on input type
        let markdownContent: string;
        let sourcePath: string = selectionSourcePath;

        if (input instanceof TFile) {
            markdownContent = await withReadTimeout(app.vault.cachedRead(input));
            markdownContent = stripFrontmatter(markdownContent);
            sourcePath = input.path;
        } else {
            markdownContent = input;
        }

        // Render the markdown content
        await withTimeout(
            MarkdownRenderer.render(app, markdownContent, content, sourcePath, renderComponent),
            RENDER_TIMEOUT_MS,
            'Rendering the note took too long.'
        );

        if (!await waitForRenderedContent(content)) {
            const name = input instanceof TFile ? input.basename : 'the selection';
            new Notice(`Some content in "${name}" was empty or still loading. Check the print.`);
        }

        setEmbeddedSourcePaths(app, content, sourcePath);
        await replaceViewEmbeds(app, content, renderComponent, sourcePath);
        removeNativeMetadataContainers(content);

        const bodyStart = frontmatterContent ? frontmatterContent.nextSibling : content.firstChild;
        const firstElement = frontmatterContent ? frontmatterContent.nextElementSibling : content.firstElementChild;
        if (withTitle && input instanceof TFile && !startsWithTitle(firstElement, input.basename)) {
            content.insertBefore(createEl('h1', { text: input.basename }), bodyStart);
        }

        await renderMermaidBlocks(content);

        const printableContent = content.cloneNode(true) as HTMLElement;
        syncPrintableCloneState(content, printableContent);
        return printableContent;

    } catch (error) {
        new Notice('Failed to generate preview content.');
        console.error('Preview generation error:', error);
        return;
    } finally {
        stage.remove();
        renderComponent.unload();
    }
}

function setEmbeddedSourcePaths(app: App, content: HTMLElement, sourcePath: string): void {
    content.querySelectorAll<HTMLElement>('.markdown-embed[src]').forEach((embed) => {
        const parentPath = embed.parentElement?.closest(`[${SOURCE_PATH_ATTRIBUTE}]`)
            ?.getAttribute(SOURCE_PATH_ATTRIBUTE) ?? sourcePath;
        const { path } = parseLinktext(embed.getAttribute('src') ?? '');
        const file = path ? app.metadataCache.getFirstLinkpathDest(path, parentPath) : null;
        embed.setAttribute(SOURCE_PATH_ATTRIBUTE, file?.path ?? parentPath);
    });
}

function startsWithTitle(element: Element | null, title: string): boolean {
    const heading = element?.matches('h1') ? element : element?.querySelector(':scope > h1:first-child');
    return heading?.textContent?.trim() === title.trim();
}

function removeNativeMetadataContainers(content: HTMLElement): void {
    content.querySelectorAll('.metadata-container').forEach((element) => {
        element.remove();
    });
}

function stripFrontmatter(markdownContent: string): string {
    const fallbackFrontmatterMatch = markdownContent.match(/^---\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?:\r?\n|$)/);

    if (fallbackFrontmatterMatch) {
        return markdownContent.slice(fallbackFrontmatterMatch[0].length);
    }

    const frontmatterInfo = getFrontMatterInfo(markdownContent);

    if (!frontmatterInfo.exists) {
        return markdownContent;
    }

    return markdownContent.slice(frontmatterInfo.contentStart);
}

let mermaidRenderCount = 0;

async function renderMermaidBlocks(content: HTMLElement): Promise<void> {
    const mermaidCodeBlocks = content.querySelectorAll<HTMLElement>('pre code.language-mermaid');
    if (mermaidCodeBlocks.length === 0) {
        return;
    }

    try {
        const mermaid: unknown = await withTimeout(loadMermaid(), MERMAID_TIMEOUT_MS, 'Loading Mermaid took too long.');
        if (!isMermaidRenderer(mermaid)) {
            return;
        }

        for (const codeElement of Array.from(mermaidCodeBlocks)) {
            const source = codeElement.textContent?.trim();
            const preElement = codeElement.closest('pre');

            if (!source || !preElement) {
                continue;
            }

            const diagramContainer = createDiv();
            diagramContainer.className = 'mermaid';

            const renderResult = await withTimeout(
                mermaid.render(`obsidian-print-mermaid-${mermaidRenderCount++}`, source),
                MERMAID_TIMEOUT_MS,
                'Rendering the Mermaid diagram took too long.'
            ).catch((error: unknown) => {
                console.error('Mermaid rendering error:', error);
                return null;
            });

            const svg = getMermaidSvg(renderResult);

            if (!svg) {
                continue;
            }

            diagramContainer.appendChild(sanitizeHTMLToDom(svg));

            if (isMermaidRenderResult(renderResult) && typeof renderResult.bindFunctions === 'function') {
                renderResult.bindFunctions(diagramContainer);
            }

            preElement.replaceWith(diagramContainer);
        }
    } catch (error) {
        console.error('Mermaid rendering error:', error);
    }
}

interface MermaidRenderer {
    render: (id: string, source: string) => Promise<unknown>;
}

interface MermaidRenderResult {
    svg: string;
    bindFunctions?: (element: HTMLElement) => void;
}

function isMermaidRenderer(value: unknown): value is MermaidRenderer {
    return isRecord(value) && typeof value.render === 'function';
}

function isMermaidRenderResult(value: unknown): value is MermaidRenderResult {
    return isRecord(value)
        && typeof value.svg === 'string'
        && (value.bindFunctions === undefined || typeof value.bindFunctions === 'function');
}

function getMermaidSvg(value: unknown): string | null {
    if (typeof value === 'string') {
        return value;
    }

    return isMermaidRenderResult(value) ? value.svg : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
