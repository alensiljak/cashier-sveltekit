/**
 * What runs before an operation that removes or replaces data: the app saves a safety snapshot
 * (see services/history/history.ts). The stores and the restore only know this hook, so that they
 * do not depend on the history.
 */
export type RiskyOperation = 'delete-all' | 'destroy' | 'reset' | 'adopt' | 'restore';

type SafetyHook = (operation: RiskyOperation) => Promise<void>;

let hook: SafetyHook | undefined;

export function setSafetyHook(next: SafetyHook | undefined): void {
	hook = next;
}

/** Call before changing anything. When it throws, the operation must not go ahead. */
export async function beforeRiskyOperation(operation: RiskyOperation): Promise<void> {
	await hook?.(operation);
}
