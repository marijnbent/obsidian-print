import { Plugin, Notice, Platform, TFile, TFolder, MarkdownView } from 'obsidian';
import { PrintSettingTab } from './settings';
import { loadPrintPluginSettings, PrintPluginSettings } from './types';
import { openPrintModal } from './utils/printModal';
import { generatePreviewContent } from './utils/generatePreviewContent';
import { generatePrintStyles } from './utils/generatePrintStyles';
import { getFolderByActiveFile } from './utils/getFolderByActiveFile';
import { getNoteCssClasses } from './utils/getNoteCssClasses';
import { generatePdfContent } from './utils/generatePdfContent';
import { generateViewContent } from './utils/generateViewContent';
import { removeDesktopPrintFrames } from './utils/desktopPrintDocument';
import { openAndroidPdfFile } from './utils/androidPrintDocument';
import { closeIosPrintModal, openIosPdfFile } from './utils/iosPrintDocument';
import { removeBrowserPrintFiles } from './utils/browserPrintDocument';
import { allowPrinting, assertPrintingAllowed, cancelPrinting, PrintCancelledError } from './utils/printLifecycle';
import { removeRenderStages } from './utils/renderedContent';

const folderPrintOrderCollator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
    ignorePunctuation: true
});

const MULTI_NOTE_BATCH_SIZE = 8;
const PREPARING_NOTICE_DELAY_MS = 700;

function isMarkdownFile(file: TFile): boolean {
    return file.extension.toLowerCase() === 'md';
}

interface ActiveFileViewLike {
    containerEl?: HTMLElement;
    file?: TFile | null;
    getViewType?: () => string;
}

interface ResolvedPrintContent {
    content: HTMLElement;
    bodyClasses?: string[];
}

export default class PrintPlugin extends Plugin {
    settings: PrintPluginSettings;
    private isPreparingPrint = false;

    async onload() {
        allowPrinting();
        this.settings = loadPrintPluginSettings(await this.loadData());

        // Keep the existing IDs because command IDs are stored in user hotkey settings.
        this.addCommand({
            id: 'print-note',
            name: 'Current note',
            callback: async () => await this.printNote(),
        });

        this.addCommand({
            id: 'print-selection',
            name: 'Selection',
            callback: async () => await this.printSelection(),
        });

        this.addCommand({
            id: 'print-folder-notes',
            name: 'All notes in current folder',
            callback: async () => await this.printFolder(),
        });

        if (Platform.isDesktopApp) {
            this.addCommand({
                id: 'open-note-in-browser',
                name: 'Current note from your browser',
                callback: async () => await this.printNoteFromBrowser(),
            });
        }

        this.addSettingTab(new PrintSettingTab(this.app, this));

        this.addRibbonIcon('printer', 'Print note', async () => {
            await this.printNote();
        });

        this.registerEvent(
            this.app.workspace.on('file-menu', (menu, file) => {
                if (file instanceof TFile) {
                    menu.addItem((item) => {
                        item
                            .setTitle('Print note')
                            .setIcon('printer')
                            .onClick(async () => await this.printNote(file));
                    });
                } else if (file instanceof TFolder) {
                    menu.addItem((item) => {
                        item
                            .setTitle('Print all notes in folder')
                            .setIcon('printer')
                            .onClick(async () => await this.printFolder(file));
                    });
                }
            })
        );

        this.registerEvent(
            this.app.workspace.on('files-menu', (menu, files) => {
                const selectedNotes = files.filter(
                    (file): file is TFile => file instanceof TFile && isMarkdownFile(file)
                );

                if (selectedNotes.length !== files.length || selectedNotes.length < 2) {
                    return;
                }

                menu.addItem((item) => {
                    item
                        .setTitle('Print selected notes')
                        .setIcon('printer')
                        .onClick(async () => await this.printSelectedNotes(selectedNotes));
                });
            })
        );

        this.registerEvent(
            this.app.workspace.on('editor-menu', (menu) => {
                menu.addItem((item) => {
                    item
                        .setTitle('Print note')
                        .setIcon('printer')
                        .onClick(async () => await this.printNote());
                })
                menu.addItem((item) => {
                    item
                        .setTitle('Print selection')
                        .setIcon('printer')
                        .onClick(async () => await this.printSelection());
                });
            })
        );
    }

    onunload() {
        cancelPrinting();
        closeIosPrintModal();
        removeRenderStages();
        removeBrowserPrintFiles();
        removeDesktopPrintFrames();
    }

    async printNote(file?: TFile) {
        await this.runPrint(() => this.prepareNotePrint(file));
    }

    async printNoteFromBrowser() {
        await this.runPrint(() => this.prepareNotePrint(undefined, true));
    }

    async printSelection() {
        await this.runPrint(() => this.prepareSelectionPrint());
    }

    async printSelectedNotes(files: TFile[]) {
        await this.runPrint(() => this.prepareSelectedNotesPrint(files));
    }

    async printFolder(folder?: TFolder) {
        await this.runPrint(() => this.prepareFolderPrint(folder));
    }

    private async runPrint(print: () => Promise<void>): Promise<void> {
        if (this.isPreparingPrint) {
            new Notice('Already preparing a print.');
            return;
        }

        this.isPreparingPrint = true;
        let notice: Notice | undefined;
        const noticeTimer = window.setTimeout(() => {
            notice = new Notice('Preparing print…', 0);
        }, PREPARING_NOTICE_DELAY_MS);

        try {
            await print();
        } catch (error) {
            if (!(error instanceof PrintCancelledError)) {
                console.error('Could not print:', error);
                new Notice('Could not print. Please try again.');
            }
        } finally {
            window.clearTimeout(noticeTimer);
            notice?.hide();
            this.isPreparingPrint = false;
        }
    }

    private async prepareNotePrint(file?: TFile, openInBrowser = false) {
        const resolvedFile = await this.resolveRequestedFile(file);

        if (!resolvedFile) {
            new Notice('No note to print.');
            return;
        }

        if (resolvedFile.extension.toLowerCase() === 'pdf' && Platform.isIosApp) {
            await openIosPdfFile(this.app, resolvedFile);
            return;
        }

        if (resolvedFile.extension.toLowerCase() === 'pdf' && Platform.isAndroidApp) {
            await openAndroidPdfFile(this.app, resolvedFile);
            return;
        }

        const printableContent = await this.resolvePrintableFileContent(resolvedFile);
        if (!printableContent) {
            return;
        }

        await this.openPrintableContent(resolvedFile.basename, printableContent, openInBrowser);
    }

    private async prepareSelectionPrint() {
        const printableSelection = await this.resolvePrintableSelection();
        if (!printableSelection) {
            return;
        }

        await this.openPrintableContent(printableSelection.title, printableSelection);
    }

    private async prepareSelectedNotesPrint(files: TFile[]) {
        await this.saveActiveFile();

        const selectedNotesContent = await this.buildMultiNotePrintContent(files);
        if (!selectedNotesContent) {
            return;
        }

        await this.openPrintableContent('Selected notes', { content: selectedNotesContent });
    }

    private async prepareFolderPrint(folder?: TFolder) {
        const activeFolder = folder || await getFolderByActiveFile(this.app);
        await this.saveActiveFile();

        if (!activeFolder) {
            new Notice('Could not resolve folder.');
            return;
        }

        const files = this.getSortedMarkdownFiles(activeFolder);

        if (files.length === 0) {
            new Notice('No Markdown files found in the folder.');
            return;
        }

        const folderContent = await this.buildMultiNotePrintContent(files);
        if (!folderContent) {
            return;
        }

        await this.openPrintableContent(activeFolder.name, { content: folderContent });
    }

    /**
     * Save the active file before printing, so we can retrieve the most recent content.
     */
    async saveActiveFile(): Promise<void> {
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);

        if (activeView) {
            await activeView.save();
        }
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    private async resolveRequestedFile(file?: TFile): Promise<TFile | null> {
        const activeFile = this.app.workspace.getActiveFile();

        if (!file || file === activeFile) {
            await this.saveActiveFile();
        }

        return file ?? activeFile;
    }

    private async resolvePrintableFileContent(file: TFile): Promise<ResolvedPrintContent | void> {
        const extension = file.extension.toLowerCase();
        if (extension === 'pdf') {
            const content = await generatePdfContent(this.app, file);
            return content ? { content } : undefined;
        }

        if (extension === 'canvas') {
            new Notice('Canvas files cannot be printed directly. Export the canvas as an image, then print that image.');
            return;
        }

        if (extension !== 'md') {
            const content = this.getPrintableNonMarkdownViewContent(file);
            return content ? { content } : undefined;
        }

        return await this.resolvePrintableMarkdownFileContent(file);
    }

    private async resolvePrintableSelection(): Promise<(ResolvedPrintContent & { title: string }) | void> {
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!activeView) {
            new Notice('No active note.');
            return;
        }

        const selection = activeView.editor.getSelection();
        if (!selection) {
            new Notice('No text selected.');
            return;
        }

        const sourceFile = activeView.file;
        const content = await generatePreviewContent(
            selection,
            false,
            this.app,
            false,
            sourceFile?.path
        );
        if (!content) {
            return;
        }

        this.setPrintSourcePath(content, sourceFile);

        return {
            title: sourceFile
                ? `${sourceFile.basename} snippet`
                : 'Selection',
            content,
            bodyClasses: this.applyNotePrintClasses(content, sourceFile)
        };
    }

    private async resolvePrintableMarkdownFileContent(file: TFile): Promise<ResolvedPrintContent | void> {
        const content = await generatePreviewContent(
            file,
            this.settings.printTitle,
            this.app,
            this.settings.printFrontmatter
        );

        if (!content) {
            return;
        }

        this.setPrintSourcePath(content, file);

        return {
            content,
            bodyClasses: this.applyNotePrintClasses(content, file)
        };
    }

    private async buildMultiNotePrintContent(files: TFile[]): Promise<HTMLElement | void> {
        const multiNoteContent = createDiv();
        const skippedNotes: string[] = [];

        for (let start = 0; start < files.length; start += MULTI_NOTE_BATCH_SIZE) {
            assertPrintingAllowed();
            const batch = files.slice(start, start + MULTI_NOTE_BATCH_SIZE);
            const batchContent = await Promise.all(batch.map((file) => this.resolvePrintableMarkdownFileContent(file)));

            batchContent.forEach((printableContent, index) => {
                if (!printableContent) {
                    skippedNotes.push(batch[index].basename);
                    return;
                }

                if (!this.settings.combineFolderNotes && multiNoteContent.childElementCount > 0) {
                    printableContent.content.addClass('obsidian-print-page-break');
                }

                multiNoteContent.append(printableContent.content);
            });
        }

        if (skippedNotes.length > 0) {
            new Notice(`Not printed: ${skippedNotes.join(', ')}`);
        }

        return multiNoteContent.childElementCount > 0 ? multiNoteContent : undefined;
    }

    private async openPrintableContent(
        title: string,
        printableContent: ResolvedPrintContent,
        openInBrowser = false
    ): Promise<void> {
        const cssString = await generatePrintStyles(this.app, this.manifest, this.settings);
        assertPrintingAllowed();

        if (openInBrowser) {
            await openPrintModal(
                this.app,
                title,
                printableContent.content,
                this.settings,
                cssString,
                printableContent.bodyClasses,
                true
            );
            return;
        }

        if (printableContent.bodyClasses) {
            await openPrintModal(
                this.app,
                title,
                printableContent.content,
                this.settings,
                cssString,
                printableContent.bodyClasses
            );
            return;
        }

        await openPrintModal(this.app, title, printableContent.content, this.settings, cssString);
    }

    private applyNotePrintClasses(content: HTMLElement, file?: TFile | null): string[] {
        const noteCssClasses = this.getNotePrintClasses(file);

        if (noteCssClasses.length > 0) {
            content.classList.add(...noteCssClasses);
        }

        return noteCssClasses;
    }

    private setPrintSourcePath(content: HTMLElement, file?: TFile | null): void {
        if (!file) {
            return;
        }

        const noteContent = content.matches('.obsidian-print-note')
            ? content
            : content.querySelector<HTMLElement>('.obsidian-print-note');

        noteContent?.setAttribute('data-obsidian-print-source-path', file.path);
    }

    private getNotePrintClasses(file?: TFile | null): string[] {
        if (!this.settings.inheritNoteCssClasses || !file) {
            return [];
        }

        return getNoteCssClasses(this.app, file);
    }

    private getPrintableNonMarkdownViewContent(file: TFile): HTMLElement | void {
        const activeView = this.getActiveFileView();

        if (!activeView || activeView.file !== file) {
            new Notice('Open the file first to print its rendered view.');
            return;
        }

        const content = generateViewContent(this.app, activeView, {
            title: this.settings.printTitle ? file.basename : undefined,
            isBase: file.extension.toLowerCase() === 'base'
        });

        if (content) {
            this.setPrintSourcePath(content, file);
        }

        return content;
    }

    private getActiveFileView(): ActiveFileViewLike | null {
        const workspaceWithActiveFileView = this.app.workspace as typeof this.app.workspace & {
            getActiveFileView?: () => ActiveFileViewLike | null;
        };
        const activeFileView = workspaceWithActiveFileView.getActiveFileView?.();
        if (activeFileView) {
            return activeFileView;
        }

        const activeLeaf = (this.app.workspace as unknown as { activeLeaf?: { view?: ActiveFileViewLike } }).activeLeaf;
        return activeLeaf?.view ?? null;
    }

    private getSortedMarkdownFiles(folder: TFolder): TFile[] {
        return folder.children
            .filter((file): file is TFile => file instanceof TFile && isMarkdownFile(file))
            .sort((left, right) => this.compareFolderPrintOrder(folder, left, right));
    }

    private compareFolderPrintOrder(folder: TFolder, left: TFile, right: TFile): number {
        const leftIsFolderNote = this.isFolderNote(folder, left);
        const rightIsFolderNote = this.isFolderNote(folder, right);

        if (leftIsFolderNote !== rightIsFolderNote) {
            return leftIsFolderNote ? -1 : 1;
        }

        const titleComparison = folderPrintOrderCollator.compare(left.basename, right.basename);
        if (titleComparison !== 0) {
            return titleComparison;
        }

        return folderPrintOrderCollator.compare(left.path, right.path);
    }

    private isFolderNote(folder: TFolder, file: TFile): boolean {
        return folderPrintOrderCollator.compare(file.basename, folder.name) === 0;
    }
}
