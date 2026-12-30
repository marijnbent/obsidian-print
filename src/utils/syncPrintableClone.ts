import { Notice } from 'obsidian';

export function syncPrintableCloneState(sourceRoot: HTMLElement, targetRoot: HTMLElement): void {
    let failedCanvasCount = 0;
    const sourceElements = [sourceRoot, ...Array.from(sourceRoot.querySelectorAll<HTMLElement>('*'))];
    const targetElements = [targetRoot, ...Array.from(targetRoot.querySelectorAll<HTMLElement>('*'))];

    sourceElements.forEach((sourceElement, index) => {
        const targetElement = targetElements[index];
        if (!targetElement) {
            return;
        }

        if (sourceElement.instanceOf(HTMLCanvasElement) && targetElement.instanceOf(HTMLCanvasElement)) {
            failedCanvasCount += replaceCanvasWithImage(sourceElement, targetElement) ? 0 : 1;
        } else if (sourceElement.instanceOf(HTMLInputElement) && targetElement.instanceOf(HTMLInputElement)) {
            targetElement.toggleAttribute('checked', sourceElement.checked);
            if (['password', 'hidden'].includes(sourceElement.type)) {
                targetElement.value = '';
                targetElement.removeAttribute('value');
            } else if (!['file', 'checkbox', 'radio'].includes(sourceElement.type)) {
                targetElement.setAttribute('value', sourceElement.value);
            }
        } else if (sourceElement.instanceOf(HTMLSelectElement) && targetElement.instanceOf(HTMLSelectElement)) {
            if (sourceElement.selectedIndex === -1 && !sourceElement.multiple) {
                targetElement.prepend(createEl('option', { attr: { hidden: '', selected: '' } }));
                targetElement.selectedIndex = 0;
            }
        } else if (sourceElement.instanceOf(HTMLOptionElement) && targetElement.instanceOf(HTMLOptionElement)) {
            targetElement.toggleAttribute('selected', sourceElement.selected);
        } else if (sourceElement.instanceOf(HTMLTextAreaElement) && targetElement.instanceOf(HTMLTextAreaElement)) {
            targetElement.textContent = sourceElement.value;
        }
    });

    targetRoot.querySelectorAll('template').forEach((template) => template.remove());

    if (failedCanvasCount > 0) {
        new Notice(`${failedCanvasCount} ${failedCanvasCount === 1 ? 'drawing' : 'drawings'} could not be printed.`);
    }
}

function replaceCanvasWithImage(sourceCanvas: HTMLCanvasElement, targetCanvas: HTMLCanvasElement): boolean {
    if (sourceCanvas.width === 0 || sourceCanvas.height === 0) {
        return true;
    }

    const dataUrl = getCanvasDataUrl(sourceCanvas);
    const targetParent = targetCanvas.parentElement;
    if (!dataUrl || !targetParent) {
        targetCanvas.replaceWith(createSpan({ text: '[Drawing could not be printed]' }));
        return false;
    }

    const imageElement = targetParent.createEl('img');

    Array.from(sourceCanvas.attributes).forEach((attribute) => {
        imageElement.setAttribute(attribute.name, attribute.value);
    });

    imageElement.src = dataUrl;

    if (!imageElement.hasAttribute('alt')) {
        imageElement.alt = '';
    }

    if (sourceCanvas.width > 0) {
        imageElement.width = sourceCanvas.width;
    }

    if (sourceCanvas.height > 0) {
        imageElement.height = sourceCanvas.height;
    }

    targetCanvas.replaceWith(imageElement);
    return true;
}

function getCanvasDataUrl(canvas: HTMLCanvasElement): string | null {
    if (typeof canvas.toDataURL !== 'function') {
        return null;
    }

    try {
        const dataUrl = canvas.toDataURL();
        return dataUrl.startsWith('data:image/') ? dataUrl : null;
    } catch {
        return null;
    }
}
