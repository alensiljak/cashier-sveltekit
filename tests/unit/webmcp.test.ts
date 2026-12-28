/*
    webmcp tests: page-tool registration is a no-op without the experimental
    browser API, registers the read-only tools when the API is present, and
    the tools delegate to the ledger service and the working-set store.
    The module keeps registration state, so each test loads a fresh copy.
*/
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	registerTool: vi.fn(),
	ensureLoaded: vi.fn(),
	query: vi.fn(),
	list: vi.fn()
}));

vi.mock('#lib/services/ledgerWorkerClient', () => ({
	default: { ensureLoaded: mocks.ensureLoaded, query: mocks.query }
}));
vi.mock('#lib/storage/xactStoreRegistry', () => ({
	getXactStore: vi.fn(() => Promise.resolve({ list: mocks.list }))
}));

type RegisteredTool = {
	name: string;
	annotations?: { readOnlyHint?: boolean };
	execute: (input: never) => Promise<unknown>;
};

function installModelContext() {
	Object.defineProperty(document, 'modelContext', {
		value: { registerTool: mocks.registerTool },
		configurable: true
	});
}

afterEach(() => {
	// @ts-expect-error removing the test stub
	delete document.modelContext;
	vi.clearAllMocks();
});

async function load() {
	vi.resetModules();
	return await import('#lib/services/webmcp');
}

function registeredTool(name: string): RegisteredTool {
	const call = mocks.registerTool.mock.calls.find(([tool]) => tool.name === name);
	expect(call, `tool "${name}" was not registered`).toBeDefined();
	return call![0] as RegisteredTool;
}

describe('registerWebMcpTools', () => {
	it('is a no-op when the browser has no model context API', async () => {
		const { registerWebMcpTools } = await load();

		expect(await registerWebMcpTools()).toBe(false);
		expect(mocks.registerTool).not.toHaveBeenCalled();
	});

	it('registers the read-only tools when the API is present', async () => {
		installModelContext();
		const { registerWebMcpTools } = await load();

		expect(await registerWebMcpTools()).toBe(true);

		const names = mocks.registerTool.mock.calls.map(([tool]) => tool.name);
		expect(names).toEqual(expect.arrayContaining(['query_ledger', 'list_working_set']));
		for (const [tool] of mocks.registerTool.mock.calls) {
			expect(tool.annotations?.readOnlyHint).toBe(true);
		}
	});

	it('does not register twice', async () => {
		installModelContext();
		const { registerWebMcpTools } = await load();

		await registerWebMcpTools();
		await registerWebMcpTools();

		expect(mocks.registerTool).toHaveBeenCalledTimes(2);
	});
});

describe('query_ledger tool', () => {
	it('rejects an empty query', async () => {
		installModelContext();
		const { registerWebMcpTools } = await load();
		await registerWebMcpTools();
		const tool = registeredTool('query_ledger');

		await expect(tool.execute({ bql: '' } as never)).rejects.toThrow(/bql/);
		expect(mocks.ensureLoaded).not.toHaveBeenCalled();
	});

	it('loads the ledger before querying and returns the result', async () => {
		installModelContext();
		mocks.query.mockResolvedValue({ columns: ['account'], rows: [['Assets:Cash']], errors: [] });
		const { registerWebMcpTools } = await load();
		await registerWebMcpTools();
		const tool = registeredTool('query_ledger');

		const result = await tool.execute({ bql: 'SELECT account' } as never);

		expect(mocks.ensureLoaded).toHaveBeenCalledBefore(mocks.query);
		expect(mocks.query).toHaveBeenCalledWith('SELECT account');
		expect(result).toEqual({ columns: ['account'], rows: [['Assets:Cash']], errors: [] });
	});
});

describe('list_working_set tool', () => {
	it('returns the working-set store records', async () => {
		installModelContext();
		mocks.list.mockResolvedValue([{ id: '01X', xact: { payee: 'Corner Cafe' } }]);
		const { registerWebMcpTools } = await load();
		await registerWebMcpTools();
		const tool = registeredTool('list_working_set');

		expect(await tool.execute({} as never)).toEqual([
			{ id: '01X', xact: { payee: 'Corner Cafe' } }
		]);
	});
});
