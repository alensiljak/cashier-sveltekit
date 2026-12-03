/*
	Cross-tab mutex on top of the Web Locks API (same tool as appTabs.ts and sharedFiles.ts).
	Where LockManager is unavailable the task just runs, unlocked.
*/

type WaitNotice = (name: string) => void;

let waitNotice: WaitNotice | null = null;

/** Registers what happens when a lock is held by another tab and the caller has to wait. */
export function setLockWaitNotice(fn: WaitNotice | null) {
	waitNotice = fn;
}

/**
 * Runs `task` while holding the exclusive lock `name`, across tabs and workers of the origin.
 * If another holder has it, `onWait` (default: the registered notice) is called once, then the
 * task queues until the lock is free.
 */
export async function withExclusiveLock<T>(
	name: string,
	task: () => Promise<T>,
	onWait?: WaitNotice
): Promise<T> {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (!locks) return task();

	let ran = false;
	const first = await locks.request(name, { ifAvailable: true }, async (lock) => {
		if (!lock) return undefined;
		ran = true;
		return { value: await task() };
	});
	if (ran) return (first as { value: T }).value;

	(onWait ?? waitNotice)?.(name);
	return locks.request(name, task) as Promise<T>;
}
