import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    generatePreviewContent: vi.fn(),
    generatePrintStyles: vi.fn(),
    openPrintModal: vi.fn(),
    getFolderByActiveFile: vi.fn()
}));

vi.mock('../src/settings', () => ({
    PrintSettingTab: class PrintSettingTab {}
}));

vi.mock('../src/utils/generatePreviewContent', () => ({
    generatePreviewContent: mocks.generatePreviewContent
}));

vi.mock('../src/utils/generatePrintStyles', () => ({
    generatePrintStyles: mocks.generatePrintStyles
}));

vi.mock('../src/utils/printModal', () => ({
    openPrintModal: mocks.openPrintModal
}));

vi.mock('../src/utils/getFolderByActiveFile', () => ({
    getFolderByActiveFile: mocks.getFolderByActiveFile
}));

import PrintPlugin from '../src/main';
import { allowPrinting } from '../src/utils/printLifecycle';
import { DEFAULT_SETTINGS } from '../src/types';
import { MarkdownView, Platform, TFile, TFolder } from 'obsidian';

function createApp() {
    const app: any = {
        workspace: {
            on: vi.fn(() => ({})),
            getActiveFile: vi.fn(() => null),
            getActiveViewOfType: vi.fn(() => null),
            getActiveFileView: vi.fn(() => null)
        },
        metadataCache: {
            getFileCache: vi.fn(() => undefined)
        },
        customCss: {
            setCssEnabledStatus: vi.fn(),
            enabledSnippets: new Set<string>(),
            snippets: {
                contains: vi.fn(() => false)
            },
            csscache: new Map<string, string>()
        }
    };

    return app;
}

function createPlugin(app = createApp()) {
    return new PrintPlugin(app as never, { dir: 'test-plugin' } as never);
}

function createFolder(name: string) {
    return Object.assign(new TFolder(), {
        name,
        children: [] as Array<TFile | TFolder>
    });
}

function createFile(path: string, basename: string, parent: TFolder) {
    return Object.assign(new TFile(), {
        path,
        basename,
        extension: path.split('.').pop() ?? 'md',
        parent
    });
}

function createMarkdownView(file: TFile, selection: string) {
    return Object.assign(Object.create(MarkdownView.prototype), {
        file,
        editor: {
            getSelection: () => selection
        },
        save: vi.fn(async () => undefined)
    });
}

function getMockNotices(): string[] {
    const globalWithNoticeStore = globalThis as typeof globalThis & {
        __obsidianMockNotices?: string[];
    };

    if (!globalWithNoticeStore.__obsidianMockNotices) {
        globalWithNoticeStore.__obsidianMockNotices = [];
    }

    return globalWithNoticeStore.__obsidianMockNotices;
}

function getWorkspaceEventHandler(app: ReturnType<typeof createApp>, eventName: string) {
    return app.workspace.on.mock.calls.find(([name]: [string]) => name === eventName)?.[1];
}

function createMenuHarness() {
    let click: (() => Promise<void>) | undefined;
    const item: any = {};
    item.setTitle = vi.fn(() => item);
    item.setIcon = vi.fn(() => item);
    item.onClick = vi.fn((handler) => {
        click = handler;
        return item;
    });

    return {
        menu: {
            addItem: vi.fn((configure) => configure(item))
        },
        item,
        getClick: () => click
    };
}

describe('PrintPlugin', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getMockNotices().length = 0;
        Platform.isDesktop = true;
        Platform.isMobile = false;
        Platform.isDesktopApp = true;
        allowPrinting();
        Platform.isMobileApp = false;
        Platform.isIosApp = false;
        Platform.isAndroidApp = false;
        mocks.generatePrintStyles.mockResolvedValue('body { color: black; }');
    });

    it('migrates the old extraClasses setting on load', async () => {
        const plugin = createPlugin();
        vi.spyOn(plugin, 'loadData').mockResolvedValue({
            extraClasses: true
        } as never);

        await plugin.onload();

        expect(plugin.settings.inheritNoteCssClasses).toBe(true);
    });

    it('applies note cssclasses when printing a note', async () => {
        const app = createApp();
        const folder = createFolder('Invoices');
        const file = createFile('Invoices/note.md', 'note', folder);
        const content = document.createElement('div');
        content.className = 'obsidian-print-note';

        app.metadataCache.getFileCache.mockReturnValue({
            frontmatter: {
                cssclasses: 'invoice compact-print'
            }
        });
        mocks.generatePreviewContent.mockResolvedValue(content);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            inheritNoteCssClasses: true
        };

        await plugin.printNote(file);

        expect(content.classList.contains('invoice')).toBe(true);
        expect(content.classList.contains('compact-print')).toBe(true);
        expect(content.getAttribute('data-obsidian-print-source-path')).toBe('Invoices/note.md');
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'note',
            content,
            plugin.settings,
            'body { color: black; }',
            ['invoice', 'compact-print']
        );
    });

    it('applies the active note cssclasses when printing a selection', async () => {
        const app = createApp();
        const folder = createFolder('Invoices');
        const file = createFile('Invoices/note.md', 'note', folder);
        const content = document.createElement('div');
        const activeView = createMarkdownView(file, 'Selected text');

        app.workspace.getActiveViewOfType.mockReturnValue(activeView);
        app.metadataCache.getFileCache.mockReturnValue({
            frontmatter: {
                cssclasses: ['invoice', 'compact-print']
            }
        });
        mocks.generatePreviewContent.mockResolvedValue(content);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            inheritNoteCssClasses: true
        };

        await plugin.printSelection();

        expect(content.classList.contains('invoice')).toBe(true);
        expect(content.classList.contains('compact-print')).toBe(true);
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'note snippet',
            content,
            plugin.settings,
            'body { color: black; }',
            ['invoice', 'compact-print']
        );
    });

    it('keeps a selection tied to its own note when another note opens meanwhile', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const file = createFile('Notes/one.md', 'one', folder);
        const content = document.createElement('div');
        content.className = 'obsidian-print-note';
        const activeView = createMarkdownView(file, 'Selected text');
        app.workspace.getActiveViewOfType.mockReturnValue(activeView);
        mocks.generatePreviewContent.mockImplementation(async () => {
            activeView.file = createFile('Private/two.md', 'two', folder);
            return content;
        });

        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        await plugin.printSelection();

        expect(content.outerHTML).toContain('Notes/one.md');
        expect(content.outerHTML).not.toContain('Private/two.md');
        expect(mocks.openPrintModal.mock.calls[0][1]).toBe('one snippet');
    });

    it('stops reading the next notes when the plugin is turned off', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const files = Array.from({ length: 40 }, (_, index) => createFile(`Notes/${index}.md`, `${index}`, folder));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        mocks.generatePreviewContent.mockImplementation(async () => {
            plugin.onunload();
            return document.createElement('div');
        });

        await plugin.printSelectedNotes(files);

        expect(mocks.generatePreviewContent.mock.calls.length).toBeLessThan(files.length);
        expect(mocks.openPrintModal).not.toHaveBeenCalled();
        allowPrinting();
    });

    it('prints selected Markdown notes in the order supplied by the File Explorer', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const secondFile = createFile('Notes/two.md', 'two', folder);
        const firstFile = createFile('Notes/one.md', 'one', folder);
        const secondContent = document.createElement('div');
        const firstContent = document.createElement('div');
        const activeView = createMarkdownView(secondFile, '');
        const menu = createMenuHarness();

        app.workspace.getActiveViewOfType.mockReturnValue(activeView);
        app.workspace.getActiveFile.mockReturnValue(secondFile);
        mocks.generatePreviewContent.mockImplementation(async (file: TFile) => (
            file === secondFile ? secondContent : firstContent
        ));

        const plugin = createPlugin(app);
        await plugin.onload();

        const filesMenuHandler = getWorkspaceEventHandler(app, 'files-menu');
        filesMenuHandler(menu.menu, [secondFile, firstFile], 'file-explorer');

        expect(menu.item.setTitle).toHaveBeenCalledWith('Print selected notes');
        expect(menu.item.setIcon).toHaveBeenCalledWith('printer');

        await menu.getClick()?.();

        expect(activeView.save).toHaveBeenCalledOnce();
        expect(mocks.generatePreviewContent.mock.calls.map(([file]) => file)).toEqual([
            secondFile,
            firstFile
        ]);
        expect(secondContent.classList.contains('obsidian-print-page-break')).toBe(false);
        expect(firstContent.classList.contains('obsidian-print-page-break')).toBe(true);
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'Selected notes',
            expect.any(HTMLDivElement),
            plugin.settings,
            'body { color: black; }'
        );

        const [, , printableContent] = mocks.openPrintModal.mock.calls[0];
        expect(Array.from((printableContent as HTMLElement).children)).toEqual([
            secondContent,
            firstContent
        ]);
    });

    it('does not offer selected-note printing for unsupported or mixed selections', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const note = createFile('Notes/note.md', 'note', folder);
        const image = createFile('Notes/image.png', 'image', folder);
        const menu = createMenuHarness();
        const plugin = createPlugin(app);

        await plugin.onload();

        const filesMenuHandler = getWorkspaceEventHandler(app, 'files-menu');
        filesMenuHandler(menu.menu, [note, image], 'file-explorer');
        filesMenuHandler(menu.menu, [note, folder], 'file-explorer');
        filesMenuHandler(menu.menu, [note], 'file-explorer');

        expect(menu.menu.addItem).not.toHaveBeenCalled();
    });

    it('uses the existing combine setting for selected notes', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const firstFile = createFile('Notes/one.md', 'one', folder);
        const secondFile = createFile('Notes/two.md', 'two', folder);
        const firstContent = document.createElement('div');
        const secondContent = document.createElement('div');

        mocks.generatePreviewContent
            .mockResolvedValueOnce(firstContent)
            .mockResolvedValueOnce(secondContent);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            combineFolderNotes: true
        };

        await plugin.printSelectedNotes([firstFile, secondFile]);

        expect(firstContent.classList.contains('obsidian-print-page-break')).toBe(false);
        expect(secondContent.classList.contains('obsidian-print-page-break')).toBe(false);
    });

    it('keeps each note classes on its own wrapper when printing a folder', async () => {
        const app = createApp();
        const folder = createFolder('Invoices');
        const firstFile = createFile('Invoices/one.md', 'one', folder);
        const secondFile = createFile('Invoices/two.md', 'two', folder);
        folder.children = [firstFile, secondFile];

        const firstContent = document.createElement('div');
        const secondContent = document.createElement('div');

        app.metadataCache.getFileCache.mockImplementation((file: TFile) => {
            if (file === firstFile) {
                return {
                    frontmatter: {
                        cssclasses: 'invoice'
                    }
                };
            }

            return {
                frontmatter: {
                    cssclasses: 'compact-print'
                }
            };
        });

        mocks.generatePreviewContent
            .mockResolvedValueOnce(firstContent)
            .mockResolvedValueOnce(secondContent);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            inheritNoteCssClasses: true
        };

        await plugin.printFolder(folder);

        expect(firstContent.classList.contains('invoice')).toBe(true);
        expect(secondContent.classList.contains('compact-print')).toBe(true);
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'Invoices',
            expect.any(HTMLDivElement),
            plugin.settings,
            'body { color: black; }'
        );
    });

    it('sorts folder printouts like the vault view, with the folder note first', async () => {
        const app = createApp();
        const folder = createFolder('Projects');
        const zetaFile = createFile('Projects/Zeta.md', 'Zeta', folder);
        const quotedTodoFile = createFile('Projects/“ToDo List…”.md', '“ToDo List…”', folder);
        const folderNote = createFile('Projects/Projects.md', 'Projects', folder);
        folder.children = [zetaFile, folderNote, quotedTodoFile];

        const zetaContent = document.createElement('div');
        const todoContent = document.createElement('div');
        const folderNoteContent = document.createElement('div');

        mocks.generatePreviewContent.mockImplementation(async (file: TFile) => {
            if (file === folderNote) {
                return folderNoteContent;
            }

            if (file === quotedTodoFile) {
                return todoContent;
            }

            return zetaContent;
        });

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS
        };

        await plugin.printFolder(folder);

        expect(mocks.generatePreviewContent.mock.calls.map(([file]) => file)).toEqual([
            folderNote,
            quotedTodoFile,
            zetaFile
        ]);
    });

    it('prints the rendered base view instead of markdown source for active base files', async () => {
        const app = createApp();
        const folder = createFolder('Dashboards');
        const file = createFile('Dashboards/books.base', 'books', folder);
        const viewContainer = document.createElement('div');
        const resultsEl = document.createElement('div');
        resultsEl.className = 'bases-view';
        resultsEl.textContent = 'Book list';
        viewContainer.appendChild(resultsEl);

        app.workspace.getActiveFile.mockReturnValue(file);
        app.workspace.getActiveFileView.mockReturnValue({
            file,
            containerEl: viewContainer
        });

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            printTitle: true
        };

        await plugin.printNote(file);

        expect(mocks.generatePreviewContent).not.toHaveBeenCalled();
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'books',
            expect.any(HTMLDivElement),
            plugin.settings,
            'body { color: black; }'
        );

        const [, , renderedContent] = mocks.openPrintModal.mock.calls[0];
        expect((renderedContent as HTMLElement).textContent).toContain('books');
        expect((renderedContent as HTMLElement).textContent).toContain('Book list');
    });

    it('prints the rendered image view instead of reading png bytes as markdown', async () => {
        const app = createApp();
        const folder = createFolder('Assets');
        const file = createFile('Assets/diagram.png', 'diagram', folder);
        const viewContainer = document.createElement('div');
        const contentEl = document.createElement('div');
        contentEl.className = 'view-content';
        const imageEl = document.createElement('img');
        imageEl.setAttribute('src', 'app://local/Assets/diagram.png');
        imageEl.setAttribute('alt', 'diagram');
        contentEl.appendChild(imageEl);
        viewContainer.appendChild(contentEl);

        app.workspace.getActiveFile.mockReturnValue(file);
        app.workspace.getActiveFileView.mockReturnValue({
            file,
            containerEl: viewContainer
        });

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            printTitle: true
        };

        await plugin.printNote(file);

        expect(mocks.generatePreviewContent).not.toHaveBeenCalled();
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'diagram',
            expect.any(HTMLDivElement),
            plugin.settings,
            'body { color: black; }'
        );

        const [, , renderedContent] = mocks.openPrintModal.mock.calls[0];
        expect((renderedContent as HTMLElement).textContent).toContain('diagram');
        expect((renderedContent as HTMLElement).querySelector('img')?.getAttribute('src')).toBe('app://local/Assets/diagram.png');
    });

    it('reports notes that fail to render and prints the rest', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const files = ['one', 'two'].map((name) => createFile(`Notes/${name}.md`, name, folder));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        mocks.generatePreviewContent.mockImplementation(async (file: TFile) => (
            file === files[0] ? undefined : document.createElement('div')
        ));

        await plugin.printSelectedNotes(files);
        expect(getMockNotices()).toContain('Not printed: one');
        expect(mocks.openPrintModal).toHaveBeenCalledOnce();

        mocks.openPrintModal.mockClear();
        mocks.generatePreviewContent.mockResolvedValue(undefined);
        await plugin.printSelectedNotes(files);
        expect(mocks.openPrintModal).not.toHaveBeenCalled();
    });

    it('explains how to print a canvas instead of printing an empty page', async () => {
        const plugin = createPlugin();
        plugin.settings = { ...DEFAULT_SETTINGS };

        await plugin.printNote(createFile('Map.canvas', 'Map', createFolder('')));

        expect(getMockNotices().join()).toContain('Export the canvas as an image');
        expect(mocks.openPrintModal).not.toHaveBeenCalled();
    });

    it('asks to open a non-markdown file before printing when no rendered view is active', async () => {
        const app = createApp();
        const folder = createFolder('Assets');
        const file = createFile('Assets/diagram.png', 'diagram', folder);

        app.workspace.getActiveFile.mockReturnValue(null);
        app.workspace.getActiveFileView.mockReturnValue(null);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS
        };

        await plugin.printNote(file);

        expect(mocks.generatePreviewContent).not.toHaveBeenCalled();
        expect(mocks.openPrintModal).not.toHaveBeenCalled();
        expect(getMockNotices()).toContain('Open the file first to print its rendered view.');
    });

    it('renders markdown notes from source even when a reading view is active', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const file = createFile('Notes/daily.md', 'daily', folder);
        const content = document.createElement('div');
        content.textContent = 'Rendered from markdown source';
        const previewContainer = document.createElement('div');
        previewContainer.className = 'markdown-reading-view';
        previewContainer.innerHTML = `
            <div class="inline-title">daily</div>
            <div class="markdown-preview-view">
                <p>Rendered preview content</p>
            </div>
        `;

        app.workspace.getActiveFile.mockReturnValue(file);
        app.workspace.getActiveFileView.mockReturnValue({
            file,
            getMode: () => 'preview',
            previewMode: {
                containerEl: previewContainer,
                rerender: vi.fn()
            }
        });
        mocks.generatePreviewContent.mockResolvedValue(content);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            printTitle: true
        };

        await plugin.printNote(file);

        expect(mocks.generatePreviewContent).toHaveBeenCalledWith(
            file,
            true,
            app,
            false
        );
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'daily',
            content,
            plugin.settings,
            'body { color: black; }',
            []
        );
    });

    it('falls back to markdown rendering when the active note is not in preview mode', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const file = createFile('Notes/daily.md', 'daily', folder);
        const content = document.createElement('div');
        content.textContent = 'Rendered from markdown source';

        app.workspace.getActiveFile.mockReturnValue(file);
        app.workspace.getActiveFileView.mockReturnValue({
            file,
            getMode: () => 'source',
            previewMode: {
                containerEl: document.createElement('div'),
                rerender: vi.fn()
            }
        });
        mocks.generatePreviewContent.mockResolvedValue(content);

        const plugin = createPlugin(app);
        plugin.settings = {
            ...DEFAULT_SETTINGS,
            printTitle: true
        };

        await plugin.printNote(file);

        expect(mocks.generatePreviewContent).toHaveBeenCalledWith(
            file,
            true,
            app,
            false
        );
        expect(mocks.openPrintModal).toHaveBeenCalledWith(
            app,
            'daily',
            content,
            plugin.settings,
            'body { color: black; }',
            []
        );
    });

    it('prepares one print at a time and recovers after an error', async () => {
        const app = createApp();
        const file = createFile('Notes/daily.md', 'daily', createFolder('Notes'));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        mocks.generatePreviewContent.mockResolvedValue(document.createElement('div'));
        mocks.openPrintModal.mockRejectedValueOnce(new Error('Print failed'));
        vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);

        await Promise.all([plugin.printNote(file), plugin.printNote(file)]);

        expect(mocks.openPrintModal).toHaveBeenCalledOnce();
        expect(getMockNotices()).toContain('Already preparing a print.');
        expect(getMockNotices()).toContain('Could not print. Please try again.');

        await plugin.printNote(file);
        expect(mocks.openPrintModal).toHaveBeenCalledTimes(2);
    });

    it('keeps folder order when notes finish rendering out of order', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        folder.children = Array.from({ length: 20 }, (_, index) => createFile(`Notes/${index}.md`, `${index}`, folder));
        mocks.generatePreviewContent.mockImplementation(async (file: TFile) => {
            await new Promise((resolve) => setTimeout(resolve, 20 - Number(file.basename)));
            const content = document.createElement('div');
            content.textContent = file.basename;
            return content;
        });
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };

        await plugin.printFolder(folder);

        const printed = mocks.openPrintModal.mock.calls[0][2] as HTMLElement;
        expect(Array.from(printed.children, (note) => note.textContent)).toEqual(folder.children.map((file) => (file as TFile).basename));
    });

    it('does not print after the plugin is turned off', async () => {
        const app = createApp();
        const file = createFile('Notes/daily.md', 'daily', createFolder('Notes'));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        mocks.generatePreviewContent.mockImplementation(async () => {
            plugin.onunload();
            return document.createElement('div');
        });

        await plugin.printNote(file);

        expect(mocks.openPrintModal).not.toHaveBeenCalled();
    });

    it('opens the original PDF on Android', async () => {
        const app = createApp();
        app.openWithDefaultApp = vi.fn();
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };
        Platform.isAndroidApp = true;

        await plugin.printNote(createFile('Files/Slides.PDF', 'Slides', createFolder('Files')));

        expect(app.openWithDefaultApp).toHaveBeenCalledWith('Files/Slides.PDF');
        expect(mocks.openPrintModal).not.toHaveBeenCalled();
    });

    it('prints the note that was open when printing started', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const first = createFile('Notes/A.md', 'A', folder);
        const second = createFile('Notes/B.md', 'B', folder);
        const view = createMarkdownView(first, '');
        app.workspace.getActiveFile.mockReturnValue(first);
        app.workspace.getActiveViewOfType.mockReturnValue(view);
        view.save.mockImplementation(async () => {
            app.workspace.getActiveFile.mockReturnValue(second);
        });
        mocks.generatePreviewContent.mockResolvedValue(document.createElement('div'));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };

        await plugin.printNote();

        expect(mocks.generatePreviewContent.mock.calls[0][0]).toBe(first);
    });

    it('saves the open note and includes .MD files when printing a folder', async () => {
        const app = createApp();
        const folder = createFolder('Notes');
        const files = [createFile('Notes/A.md', 'A', folder), createFile('Notes/B.MD', 'B', folder)];
        folder.children = files;
        const view = createMarkdownView(files[0], '');
        app.workspace.getActiveViewOfType.mockReturnValue(view);
        mocks.generatePreviewContent.mockImplementation(async () => document.createElement('div'));
        const plugin = createPlugin(app);
        plugin.settings = { ...DEFAULT_SETTINGS };

        await plugin.printFolder(folder);

        expect(view.save).toHaveBeenCalledOnce();
        expect(mocks.generatePreviewContent.mock.calls.map(([file]) => file)).toEqual(files);
    });
});
