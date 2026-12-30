/*
    loadAccount: reads one account row from the ledger.

    Regression cover for the account-picker deadlock: a working-set transaction
    whose accounts are not opened in the book makes the whole ledger carry E1001
    validation errors, and those ride along in every query result. loadAccount
    must tolerate them (they carry a source file) and only throw on genuine
    query errors (BQL syntax etc., no file) — otherwise the transaction editor
    cannot let the user fix exactly such transactions.
*/
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ledgerWorkerClient', () => ({ default: { query: vi.fn() } }));

import { loadAccount } from '#lib/services/accountsService';

const columns = ['account', 'open', 'close', 'currencies', 'booking'];

const result = (rows: unknown[][], errors: unknown[] = []) => ({ columns, rows, errors });

/** A ledger-wide validation error, as rustledger reports it (tied to a source file). */
const ledgerError = (message: string) => ({
	code: 'E1001',
	file: 'cashier.bean',
	line: 43,
	phase: 'validate',
	severity: 'error',
	message
});

/** A genuine BQL query error (no source position). */
const queryError = (message: string) => ({
	code: null,
	file: null,
	line: null,
	phase: null,
	severity: 'error',
	message
});

describe('loadAccount', () => {
	it('returns the account with its currencies', async () => {
		const queryFn = vi.fn(async () =>
			result([['Assets:Bank:Checking', '2020-01-01', null, ['EUR'], null]])
		);

		const account = await loadAccount('Assets:Bank:Checking', queryFn);

		expect(account.name).toBe('Assets:Bank:Checking');
		expect(account.exists).toBe(true);
		expect(account.balances).toEqual({ EUR: 0 });
		expect(queryFn).toHaveBeenCalledWith(
			"SELECT * FROM accounts WHERE account = 'Assets:Bank:Checking'"
		);
	});

	it('tolerates ledger-wide validation errors riding along in the result', async () => {
		// A working-set transaction with unopened accounts makes every query
		// result carry E1001s; the account row itself is still returned.
		const queryFn = vi.fn(async () =>
			result(
				[['Assets:Bank:Checking', '2020-01-01', null, ['EUR'], null]],
				[
					ledgerError('Account Assets:Investments:Scalable:Cash:EUR was never opened'),
					ledgerError('Account Income:Investments:Dividend:Scalable:XYZZ was never opened')
				]
			)
		);

		const account = await loadAccount('Assets:Bank:Checking', queryFn);

		expect(account.name).toBe('Assets:Bank:Checking');
		expect(account.balances).toEqual({ EUR: 0 });
	});

	it('still throws on genuine query errors', async () => {
		const queryFn = vi.fn(async () =>
			result([], [queryError("syntax error at position 12: unexpected token 'WHERE'")])
		);

		await expect(loadAccount('Assets:Bank:Checking', queryFn)).rejects.toThrow(
			"syntax error at position 12: unexpected token 'WHERE'"
		);
	});

	it('returns a non-existing account when the query finds no row', async () => {
		const queryFn = vi.fn(async () => result([]));

		const account = await loadAccount('Assets:Nope', queryFn);

		expect(account.name).toBe('Assets:Nope');
		expect(account.exists).toBe(false);
	});

	it('throws when several rows match the name', async () => {
		const queryFn = vi.fn(async () =>
			result([
				['Assets:Bank:Checking', '2020-01-01', null, ['EUR'], null],
				['Assets:Bank:Checking', '2021-01-01', null, ['EUR'], null]
			])
		);

		await expect(loadAccount('Assets:Bank:Checking', queryFn)).rejects.toThrow(
			'Multiple accounts found with name "Assets:Bank:Checking"'
		);
	});
});
