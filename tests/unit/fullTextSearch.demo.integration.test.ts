/*
    user-flows "full-text search finds text in the demo files" (e2e:
    tests/e2e/user-flows.spec.ts): the /search/full-text flow over the demo
    book as it sits in OPFS after demo activation (fake OPFS seeded with the
    same tree demoDataService writes).
*/
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSearchableFiles, parseSearchTerms, searchInFiles } from '#lib/utils/fullTextSearch';
import { demoOpfsTree } from '../helpers/demoLedger';
import { opfsRoot, seedFakeOpfs } from '../helpers/fakeOpfs';

beforeEach(() => {
	seedFakeOpfs(opfsRoot(), demoOpfsTree());
});

describe('full-text search over the demo book in OPFS', () => {
	it('finds "Acme" in cashier-demo/book.bean with the matching line text', async () => {
		const files = await loadSearchableFiles();
		// the demo files are searchable and listed under their OPFS paths
		const book = files.find((f) => f.path === 'cashier-demo/book.bean');
		expect(book).toBeTruthy();

		const matches = searchInFiles(files, parseSearchTerms('Acme'));
		const inBook = matches.filter((m) => m.path === 'cashier-demo/book.bean');
		expect(inBook.length).toBeGreaterThan(0);
		expect(inBook.some((m) => /Acme Corp/.test(m.text))).toBe(true);
	});

	it('a term that matches nothing returns no matches (and never throws)', async () => {
		const files = await loadSearchableFiles();
		expect(searchInFiles(files, parseSearchTerms('no-such-thing-anywhere'))).toEqual([]);
	});
});
