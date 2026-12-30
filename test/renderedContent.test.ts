import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderStage, removeRenderStages, waitForRenderedContent } from '../src/utils/renderedContent';

describe('waitForRenderedContent', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function render(html: string): HTMLElement {
        const content = document.createElement('div');
        content.innerHTML = html;
        return content;
    }

    it('does not delay static notes', async () => {
        await expect(waitForRenderedContent(render('<p>Text</p><pre><code>x</code></pre>'))).resolves.toBe(true);
    });

    it('waits for a plugin block that fills in later', async () => {
        const content = render('<div class="block-language-dataviewjs"></div>');
        let settled = false;
        const waiting = waitForRenderedContent(content).then((result) => {
            settled = true;
            return result;
        });

        await vi.advanceTimersByTimeAsync(1500);
        expect(settled).toBe(false);

        content.firstElementChild!.textContent = 'Result';
        await vi.advanceTimersByTimeAsync(400);
        await expect(waiting).resolves.toBe(true);
    });

    it.each([
        '<span class="internal-embed" src="Child"></span>',
        '<div class="block-language-tasks"><div class="plugin-tasks-query-result"><ul></ul></div></div>',
        '<div class="bases-embed"><div>Sort</div><div class="is-loading"></div></div>',
        '<span class="internal-embed image-embed" src="a.png"></span>',
        '<div class="block-language-x"><table><tbody></tbody></table></div>',
        '<div class="block-language-x"><button><svg></svg></button></div>'
    ])('waits for late content in %s', async (html) => {
        const content = render(html);
        let settled = false;
        const waiting = waitForRenderedContent(content).then((result) => {
            settled = true;
            return result;
        });

        await vi.advanceTimersByTimeAsync(650);
        expect(settled).toBe(false);

        content.innerHTML = '<div class="internal-embed is-loaded">Result</div>';
        await vi.advanceTimersByTimeAsync(400);
        await expect(waiting).resolves.toBe(true);
    });

    it('accepts a loaded embed of an empty note', async () => {
        const waiting = waitForRenderedContent(render('<span class="internal-embed is-loaded"></span>'));
        await vi.advanceTimersByTimeAsync(400);
        await expect(waiting).resolves.toBe(true);
    });

    it('reports a block that stays empty', async () => {
        const waiting = waitForRenderedContent(render('<div class="block-language-dataviewjs"></div>'));
        await vi.advanceTimersByTimeAsync(5100);
        await expect(waiting).resolves.toBe(false);
    });

    it('reports content that never stops changing', async () => {
        const content = render('<div class="block-language-clock">0</div>');
        const timer = setInterval(() => {
            content.firstElementChild!.textContent += '.';
        }, 100);
        const waiting = waitForRenderedContent(content);
        await vi.advanceTimersByTimeAsync(10100);
        clearInterval(timer);
        await expect(waiting).resolves.toBe(false);
    });
});

describe('createRenderStage', () => {
    it('keeps rendered controls out of reach and removes them', () => {
        const stage = createRenderStage(document.createElement('div'));
        expect(stage.hasAttribute('inert')).toBe(true);
        removeRenderStages();
        expect(stage.isConnected).toBe(false);
    });
});
