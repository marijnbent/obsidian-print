import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as obsidian from 'obsidian';
import { TFile } from 'obsidian';
import { generatePdfContent, renderPdfPages } from '../src/utils/generatePdfContent';

const app = { vault: { readBinary: async () => new ArrayBuffer(4) } };
const file = Object.assign(new TFile(), { path: 'Doc.pdf' });

describe('renderPdfPages', () => {
    const destroy = vi.fn(async () => undefined);
    const cleanup = vi.fn();
    let currentPage = 0;

    beforeEach(() => {
        destroy.mockClear();
        cleanup.mockClear();
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
        vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => `data:image/jpeg;base64,${currentPage}`);
        vi.spyOn(obsidian, 'loadPdfJs').mockResolvedValue({
            getDocument: () => ({
                destroy,
                promise: Promise.resolve({
                    numPages: 12,
                    getPage: async (pageNumber: number) => ({
                        getViewport: ({ scale }: { scale: number }) => ({ width: 300 * scale, height: 400 * scale }),
                        render: () => {
                            currentPage = pageNumber;
                            return { promise: Promise.resolve() };
                        },
                        cleanup
                    })
                })
            })
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('renders every page in order and releases the document', async () => {
        const pages = await renderPdfPages(app as never, file);

        expect(pages.map((page) => page.src)).toEqual(
            Array.from({ length: 12 }, (_, index) => `data:image/jpeg;base64,${index + 1}`)
        );
        expect(cleanup).toHaveBeenCalledTimes(12);
        expect(destroy).toHaveBeenCalledOnce();
    });

    it('renders only the requested page', async () => {
        const pages = await renderPdfPages(app as never, file, 5);
        expect(pages.map((page) => page.alt)).toEqual(['Page 5']);
    });

    it('fails instead of printing a page that could not be encoded', async () => {
        vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValue('data:,');
        vi.spyOn(console, 'error').mockImplementation(() => undefined);

        await expect(generatePdfContent(app as never, file)).resolves.toBeUndefined();
        expect(destroy).toHaveBeenCalledOnce();
    });

    it('stops waiting for a PDF that never opens', async () => {
        vi.useFakeTimers();
        vi.mocked(obsidian.loadPdfJs).mockResolvedValue({
            getDocument: () => ({ destroy, promise: new Promise(() => undefined) })
        });
        const failure = expect(renderPdfPages(app as never, file)).rejects.toThrow('Reading the PDF took too long.');
        await vi.advanceTimersByTimeAsync(31000);
        await failure;
        expect(destroy).toHaveBeenCalledOnce();
    });
});
