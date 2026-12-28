/*
    appService tests
*/

import { Posting, Xact } from '#lib/data/model';
import appService from '#lib/services/appService';
import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
import { assert, expect, test, vi } from 'vitest';

vi.mock('#lib/services/ledgerReload', () => ({ reloadLedgerFromOpfs: vi.fn() }));

test('duplicating xact', () => {
	const existing = new Xact();
	existing.id = 123;
	existing.date = '2024-12-13';
	existing.payee = 'Supermarket';
	existing.note = 'some food';

	const p1 = new Posting();
	p1.account = 'Expenses:Food';
	p1.amount = 20;
	p1.currency = 'EUR';
	const p2 = new Posting();
	p2.account = 'Assets:Cash';
	//p2.amount
	existing.postings = [p1, p2];

	const actual = appService.createXactFrom(existing);

	// assert
	//assert.deepEqual(actual, existing)
	assert.equal(actual.date, existing.date);
	assert.equal(actual.payee, existing.payee);
	assert.equal(actual.note, existing.note);
	assert.deepEqual(actual.postings, existing.postings);
});

test('writeBookFilename reloads the ledger only when the book changes', async () => {
	vi.mocked(reloadLedgerFromOpfs).mockClear();

	// First link: no previous book → reload.
	await appService.writeBookFilename('book-a.bean');
	expect(reloadLedgerFromOpfs).toHaveBeenCalledTimes(1);

	// Re-saving the same book → no reload.
	await appService.writeBookFilename('book-a.bean');
	expect(reloadLedgerFromOpfs).toHaveBeenCalledTimes(1);

	// Changing the book → reload (the cache key does not include the book
	// filename, so without this the old book's cache would be served stale).
	await appService.writeBookFilename('book-b.bean');
	expect(reloadLedgerFromOpfs).toHaveBeenCalledTimes(2);
});
