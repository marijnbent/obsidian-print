const ASSET_TIMEOUT_MS = 10000;

export async function waitForDocumentAssets(doc: Document): Promise<number> {
    const images = Array.from(doc.querySelectorAll<HTMLImageElement>('img[src]'));
    const imagePromises = images
        .filter((image) => !image.complete)
        .map((image) => new Promise<void>((resolve) => {
            image.addEventListener('load', () => resolve(), { once: true });
            image.addEventListener('error', () => resolve(), { once: true });
        }));
    const fontPromise = doc.fonts?.ready
        .then(() => undefined)
        .catch(() => undefined) ?? Promise.resolve();
    let timeoutId = 0;
    const timeout = new Promise<void>((resolve) => {
        timeoutId = window.setTimeout(resolve, ASSET_TIMEOUT_MS);
    });

    await Promise.race([
        Promise.all([fontPromise, ...imagePromises]).then(() => undefined),
        timeout
    ]);
    window.clearTimeout(timeoutId);

    return images.filter((image) => !image.complete || image.naturalWidth === 0).length;
}
