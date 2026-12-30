import { App, Notice } from 'obsidian';
import { createPortablePrintDocument, showPortableImageWarning } from './portablePrintDocument';
import { assertPrintingAllowed } from './printLifecycle';
import { restrictPrintHtml } from './runtimePrintStyles';

interface NodeModules {
    electron: { shell: { openPath: (path: string) => Promise<string> } };
    fs: {
        promises: {
            mkdtemp: (prefix: string) => Promise<string>;
            writeFile: (path: string, data: string, options: { mode: number }) => Promise<void>;
        };
        rmSync: (path: string, options: { recursive: boolean; force: boolean }) => void;
    };
    os: { tmpdir: () => string };
    path: { join: (...parts: string[]) => string };
}

let printFolder: string | null = null;
let printCount = 0;

export async function openBrowserPrintDocument(
    app: App,
    title: string,
    content: HTMLElement,
    cssText: string,
    bodyClasses: string[] = [],
    includeAppClasses = true
): Promise<void> {
    const portableDocument = await createPortablePrintDocument(
        app,
        title,
        content,
        cssText,
        bodyClasses,
        includeAppClasses
    );
    assertPrintingAllowed();

    const fs = loadNodeModule('fs');
    const path = loadNodeModule('path');
    printFolder ??= await fs.promises.mkdtemp(path.join(loadNodeModule('os').tmpdir(), 'obsidian-print-'));
    const filePath = path.join(printFolder, `print-${++printCount}.html`);
    try {
        assertPrintingAllowed();
        await fs.promises.writeFile(filePath, restrictPrintHtml(portableDocument.html), { mode: 0o600 });
        assertPrintingAllowed();
    } catch (error) {
        removeBrowserPrintFiles();
        throw error;
    }

    const openError = await loadNodeModule('electron').shell.openPath(filePath);
    if (openError) {
        throw new Error(openError);
    }

    showPortableImageWarning(portableDocument.failedImageCount);
    new Notice('Opened in your browser. Print it from there.');
}

export function removeBrowserPrintFiles(): void {
    if (!printFolder) {
        return;
    }

    try {
        loadNodeModule('fs').rmSync(printFolder, { recursive: true, force: true });
    } catch (error) {
        console.error('Could not remove the temporary print files:', error);
    }
    printFolder = null;
}

function loadNodeModule<Name extends keyof NodeModules>(name: Name): NodeModules[Name] {
    const load = (window as Window & { require?: (name: string) => unknown }).require;
    if (typeof load !== 'function') {
        throw new Error('This command needs the Obsidian desktop app.');
    }
    return load(name) as NodeModules[Name];
}
