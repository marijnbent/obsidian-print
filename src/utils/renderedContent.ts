const QUIET_MS = 250;
const PENDING_CONTENT_TIMEOUT_MS = 5000;
const CONTENT_TIMEOUT_MS = 10000;
const CHECK_INTERVAL_MS = 50;
const VISIBLE_CONTENT_SELECTOR = 'img, svg, canvas, video, audio, iframe, input, hr';
const PENDING_CONTENT_SELECTOR = [
    '.internal-embed:not(.is-loaded)',
    'div[class*="block-language-"]'
].join(',');
const DYNAMIC_CONTENT_SELECTOR = [
    '.internal-embed:not(.image-embed)',
    '.internal-embed:not(.is-loaded)',
    '.bases-embed',
    '[class*="block-language-"]',
    ':not(pre) > code'
].join(',');

export function createRenderStage(content: HTMLElement): HTMLElement {
    const stage = createDiv();
    stage.className = 'obsidian-print-render-stage';
    stage.setAttribute('aria-hidden', 'true');
    stage.setAttribute('inert', '');
    stage.appendChild(content);
    document.body.appendChild(stage);
    return stage;
}

export function removeRenderStages(): void {
    document.querySelectorAll('.obsidian-print-render-stage').forEach((stage) => stage.remove());
}

export async function waitForRenderedContent(content: HTMLElement): Promise<boolean> {
    if (!content.querySelector(DYNAMIC_CONTENT_SELECTOR)) {
        return true;
    }

    const startedAt = Date.now();
    let changedAt = startedAt;
    const observer = new MutationObserver(() => {
        changedAt = Date.now();
    });
    observer.observe(content, { childList: true, characterData: true, subtree: true });

    try {
        while (Date.now() - startedAt < CONTENT_TIMEOUT_MS) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, CHECK_INTERVAL_MS));

            const now = Date.now();
            const isPending = hasPendingContent(content);
            const waitsForContent = isPending && now - startedAt < PENDING_CONTENT_TIMEOUT_MS;
            if (!waitsForContent && now - changedAt >= QUIET_MS) {
                return !isPending;
            }
        }

        return false;
    } finally {
        observer.disconnect();
    }
}

function hasPendingContent(content: HTMLElement): boolean {
    return content.querySelector('.bases-embed .is-loading') !== null
        || Array.from(content.querySelectorAll(PENDING_CONTENT_SELECTOR)).some(isEffectivelyEmpty);
}

function isEffectivelyEmpty(element: Element): boolean {
    return !element.textContent?.trim()
        && !Array.from(element.querySelectorAll(VISIBLE_CONTENT_SELECTOR)).some((child) => !child.closest('button'));
}
