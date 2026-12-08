export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls `check` every `intervalMs` until it returns true, or throws after `timeoutMs`. */
export const pollUntil = async (
	description: string,
	check: (elapsedMs: number) => Promise<boolean>,
	{ intervalMs = 5_000, timeoutMs = 10 * 60_000 }: { intervalMs?: number; timeoutMs?: number } = {},
): Promise<void> => {
	const start = Date.now();
	while (!(await check(Date.now() - start))) {
		if (Date.now() - start > timeoutMs) {
			throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${description}`);
		}
		await sleep(intervalMs);
	}
};
