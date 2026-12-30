import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { allowPrinting, cancelPrinting } from '../src/utils/printLifecycle';
import { openBrowserPrintDocument, removeBrowserPrintFiles } from '../src/utils/browserPrintDocument';

describe('openBrowserPrintDocument', () => {
    const openPath = vi.fn(async (_path: string) => '');

    beforeEach(() => {
        openPath.mockClear();
        const modules: Record<string, unknown> = { fs, os, path, electron: { shell: { openPath } } };
        (window as unknown as { require: unknown }).require = (name: string) => modules[name];
    });

    afterEach(() => {
        allowPrinting();
        removeBrowserPrintFiles();
        delete (window as unknown as { require?: unknown }).require;
    });

    it('opens a private page without scripts and removes it afterwards', async () => {
        const content = document.createElement('div');
        content.textContent = 'Printable text';

        await openBrowserPrintDocument({} as never, 'Q4: plan/budget', content, 'body { color: red; }');

        const filePath = openPath.mock.calls[0][0];
        expect(path.basename(filePath)).toMatch(/^print-\d+\.html$/);
        expect(path.dirname(path.dirname(filePath))).toBe(os.tmpdir());
        expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);
        const html = fs.readFileSync(filePath, 'utf8');
        expect(html).toContain('Printable text');
        expect(html).toContain('<title>Q4: plan/budget</title>');
        expect(html).toContain("default-src 'none'");

        removeBrowserPrintFiles();
        expect(fs.existsSync(path.dirname(filePath))).toBe(false);
    });

    it('fails when no app can open the page', async () => {
        openPath.mockResolvedValueOnce('No application found');
        await expect(openBrowserPrintDocument({} as never, 'Note', document.createElement('div'), ''))
            .rejects.toThrow('No application found');
    });

    it('keeps two notes with the same name apart', async () => {
        for (const text of ['First', 'Second']) {
            const content = document.createElement('div');
            content.textContent = text;
            await openBrowserPrintDocument({} as never, 'Report', content, '');
        }

        const [first, second] = openPath.mock.calls.map(([filePath]) => fs.readFileSync(filePath, 'utf8'));
        expect(first).toContain('First');
        expect(second).toContain('Second');
    });

    it('leaves nothing behind when the plugin is turned off meanwhile', async () => {
        const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('obsidian-print-'));
        const printing = openBrowserPrintDocument({} as never, 'Note', document.createElement('div'), '');
        cancelPrinting();

        await expect(printing).rejects.toThrow();
        expect(openPath).not.toHaveBeenCalled();
        expect(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('obsidian-print-'))).toEqual(before);
    });
});
