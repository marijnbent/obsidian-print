const READ_TIMEOUT_MS = 30000;

export async function withTimeout<T>(task: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timeoutId = 0;
    const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    });

    try {
        return await Promise.race([task, timeout]);
    } finally {
        window.clearTimeout(timeoutId);
    }
}

export async function withReadTimeout<T>(task: Promise<T>): Promise<T> {
    return await withTimeout(task, READ_TIMEOUT_MS, 'Reading a file took too long.');
}
