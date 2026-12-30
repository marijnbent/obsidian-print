let isPrintingAllowed = true;

export class PrintCancelledError extends Error {}

export function allowPrinting(): void {
    isPrintingAllowed = true;
}

export function cancelPrinting(): void {
    isPrintingAllowed = false;
}

export function assertPrintingAllowed(): void {
    if (!isPrintingAllowed) {
        throw new PrintCancelledError('The plugin was turned off.');
    }
}
