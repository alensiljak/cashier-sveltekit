/**
 * WebMCP page tools — expose Cashier's read-only services to browser AI agents.
 *
 * WebMCP (experimental, W3C Community Group draft) lets a page register
 * structured "tools" that AI agents in the browser can discover and call
 * directly, instead of automating the DOM. The browser exposes the API as
 * `document.modelContext` (older Chrome: `navigator.modelContext`); when the
 * browser does not support it, registration is a no-op and the app behaves
 * exactly as before.
 *
 * Tools are thin wrappers over the same services the UI uses, so they stay
 * correct across UI redesigns. This module intentionally registers READ-ONLY
 * tools only: anything that mutates the working set or the book must go
 * through an explicit user-consent design first (WebMCP has no built-in
 * consent model for consequential actions).
 *
 * The executor validates inputs itself — JSON Schema describes shape, it does
 * not enforce authorization.
 */

import fullLedgerService from '#lib/services/ledgerWorkerClient';
import { getXactStore } from '#lib/storage/xactStoreRegistry';

// ---------------------------------------------------------------------------
// Minimal structural types for the experimental API (not yet in the TS DOM lib)
// ---------------------------------------------------------------------------

interface WebMcpTool<Input = unknown, Output = unknown> {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	outputSchema?: Record<string, unknown>;
	annotations?: { readOnlyHint?: boolean };
	execute: (input: Input) => Promise<Output>;
}

interface ModelContextLike {
	registerTool: (tool: WebMcpTool<never, unknown>) => Promise<void> | void;
}

function modelContext(): ModelContextLike | undefined {
	const doc = document as Document & { modelContext?: ModelContextLike };
	const nav = navigator as Navigator & { modelContext?: ModelContextLike };
	return doc.modelContext ?? nav.modelContext;
}

/** Round-trip through JSON so tool results are always JSON-serializable. */
function toJson<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const queryLedgerTool: WebMcpTool<{ bql: string }> = {
	name: 'query_ledger',
	description:
		"Run a BQL query against the loaded Beancount ledger (the book files plus this device's working set) and return the result columns and rows. The ledger is loaded on demand. Example: \"SELECT date, payee, account, number, currency WHERE account ~ 'Expenses' ORDER BY date DESC LIMIT 10\".",
	inputSchema: {
		type: 'object',
		properties: {
			bql: {
				type: 'string',
				description: 'The BQL query to run, e.g. "SELECT account, sum(number), currency".'
			}
		},
		required: ['bql'],
		additionalProperties: false
	},
	outputSchema: {
		type: 'object',
		properties: {
			columns: { type: 'array', items: { type: 'string' } },
			rows: { type: 'array', items: { type: 'array' } },
			errors: { type: 'array' }
		},
		required: ['columns', 'rows', 'errors']
	},
	annotations: { readOnlyHint: true },
	async execute({ bql }) {
		if (typeof bql !== 'string' || !bql.trim()) {
			throw new Error('query_ledger requires a non-empty "bql" string.');
		}
		// Standard: load the ledger before reading it — query() answers an
		// unloaded engine with an empty result, indistinguishable from a real one.
		await fullLedgerService.ensureLoaded();
		return toJson(await fullLedgerService.query(bql));
	}
};

const listWorkingSetTool: WebMcpTool<Record<string, never>> = {
	name: 'list_working_set',
	description:
		'List the transactions in this device\'s working set: the transactions entered on this device that are not yet archived into the book files. Each entry has a stable record "id", the creating device "origin", and the "xact" (date, payee, note, flag, postings with account/amount/currency, and metadata).',
	inputSchema: {
		type: 'object',
		properties: {},
		additionalProperties: false
	},
	outputSchema: {
		type: 'array',
		items: { type: 'object' }
	},
	annotations: { readOnlyHint: true },
	async execute() {
		const store = await getXactStore();
		return toJson(await store.list());
	}
};

// `never` as the input type: any concrete tool input is contravariantly
// assignable to it, so heterogeneous tools share one array type.
const TOOLS: WebMcpTool<never, unknown>[] = [queryLedgerTool, listWorkingSetTool];

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

let registered = false;

/**
 * Register Cashier's page tools with the browser's model context.
 * Returns true when the browser supports WebMCP (whether or not registration
 * had already happened), false when the API is absent. Safe to call repeatedly.
 */
export async function registerWebMcpTools(): Promise<boolean> {
	const mc = modelContext();
	if (!mc) return false;
	if (registered) return true;
	registered = true;

	for (const tool of TOOLS) {
		try {
			await mc.registerTool(tool);
			console.info(`[webmcp] Registered page tool "${tool.name}"`);
		} catch (err) {
			console.error(`[webmcp] Failed to register page tool "${tool.name}":`, err);
		}
	}
	return true;
}
