/*
    resolveAccountSelection: the posting-currency decision after an account
    pick (buy-trade-entry task 3.1). The currency comes from the account's
    declared balance currency only when the account exists in the ledger;
    otherwise the posting keeps its existing non-empty currency, falling back
    to the book's default when blank (||, not ??).
*/
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ledgerWorkerClient', () => ({ default: { query: vi.fn() } }));

import { Account } from '#lib/data/model';
import { resolveAccountSelection } from '#lib/services/accountsService';

function existingAccount(name: string, balances: Record<string, number>): Account {
	const account = new Account(name);
	account.exists = true;
	account.balances = balances;
	return account;
}

function missingAccount(name: string): Account {
	const account = new Account(name);
	account.exists = false;
	return account;
}

describe('resolveAccountSelection', () => {
	it('existing account yields its balance currency', async () => {
		const load = vi.fn(async () => existingAccount('Assets:Bank:Checking', { EUR: 100 }));
		const { accountName, currency } = await resolveAccountSelection(
			'Assets:Bank:Checking',
			undefined,
			'USD',
			load
		);
		expect(accountName).toBe('Assets:Bank:Checking');
		expect(currency).toBe('EUR');
	});

	it('existing account prefers the default currency when it holds a balance in it', async () => {
		const load = vi.fn(async () => existingAccount('Assets:Bank:Checking', { EUR: 100, USD: 50 }));
		const { currency } = await resolveAccountSelection('Assets:Bank:Checking', '', 'USD', load);
		expect(currency).toBe('USD');
	});

	it('missing account with blank currency yields the default', async () => {
		const load = vi.fn(async () => missingAccount('Assets:Nope'));
		const { accountName, currency } = await resolveAccountSelection('Assets:Nope', '', 'EUR', load);
		expect(accountName).toBe('Assets:Nope');
		expect(currency).toBe('EUR');
	});

	it('missing account with unset currency yields the default', async () => {
		const load = vi.fn(async () => missingAccount('Assets:Nope'));
		const { currency } = await resolveAccountSelection('Assets:Nope', undefined, 'EUR', load);
		expect(currency).toBe('EUR');
	});

	it('missing account keeps an existing currency', async () => {
		const load = vi.fn(async () => missingAccount('Assets:Nope'));
		const { currency } = await resolveAccountSelection('Assets:Nope', 'VGEB.DE', 'EUR', load);
		expect(currency).toBe('VGEB.DE');
	});

	it('lookup error keeps an existing currency', async () => {
		const load = vi.fn(async () => {
			throw new Error('ledger not loaded');
		});
		const { accountName, currency } = await resolveAccountSelection(
			'Assets:Bank:Checking',
			'GBP',
			'EUR',
			load
		);
		expect(accountName).toBe('Assets:Bank:Checking');
		expect(currency).toBe('GBP');
	});

	it('lookup error with blank currency falls back to the default', async () => {
		const load = vi.fn(async () => {
			throw new Error('ledger not loaded');
		});
		const { currency } = await resolveAccountSelection('Assets:Bank:Checking', '', 'EUR', load);
		expect(currency).toBe('EUR');
	});

	it('existing account with no declared currencies keeps an existing currency', async () => {
		// An open account with no transactions declares no currencies — there is
		// no balance currency to take, so the posting keeps its own.
		const load = vi.fn(async () => existingAccount('Assets:Bank:Checking', {}));
		const { currency } = await resolveAccountSelection(
			'Assets:Bank:Checking',
			'VGEB.DE',
			'EUR',
			load
		);
		expect(currency).toBe('VGEB.DE');
	});

	it('existing account with no declared currencies and blank currency yields the default', async () => {
		const load = vi.fn(async () => {
			const account = new Account('Assets:Bank:Checking');
			account.exists = true;
			// balances left undefined, as loadAccount leaves it when the row has
			// no currencies column value.
			return account;
		});
		const { currency } = await resolveAccountSelection('Assets:Bank:Checking', '', 'EUR', load);
		expect(currency).toBe('EUR');
	});
});
