import { describe, it, expect } from 'vitest';
import { suggestAccount, unknownAccountIssues } from '#lib/data/validation';

describe('unknownAccountIssues', () => {
	const known = new Set([
		'Assets:Investment:Easybank:Easy-Verrechnungskonto-EUR',
		'Assets:Cash',
		'Expenses:Groceries',
		'Income:Dividends'
	]);

	it('reports nothing when all posting accounts are open in the ledger', () => {
		expect(unknownAccountIssues(['Assets:Cash', 'Expenses:Groceries'], known)).toEqual([]);
	});

	it('skips blank accounts', () => {
		expect(unknownAccountIssues(['', 'Assets:Cash'], known)).toEqual([]);
	});

	it('warns for an account that is not open in the ledger', () => {
		const issues = unknownAccountIssues(['Assets:Unknown'], known);
		expect(issues).toHaveLength(1);
		expect(issues[0].kind).toBe('warning');
		expect(issues[0].message).toContain('"Assets:Unknown"');
		expect(issues[0].message).toContain('not open in the ledger');
	});

	it('reports each unknown account once even when used by several postings', () => {
		const issues = unknownAccountIssues(['Assets:Unknown', 'Assets:Unknown'], known);
		expect(issues).toHaveLength(1);
	});

	it('suggests the renamed account for a close match', () => {
		const issues = unknownAccountIssues(
			['Assets:Investments:Easybank:Easy-Verrechnungskonto-EUR'],
			known
		);
		expect(issues).toHaveLength(1);
		expect(issues[0].message).toContain(
			'did you mean "Assets:Investment:Easybank:Easy-Verrechnungskonto-EUR"?'
		);
	});

	it('offers no suggestion for an unrelated account name', () => {
		const issues = unknownAccountIssues(['Liabilities:CreditCard:Totally-Different-Bank'], known);
		expect(issues).toHaveLength(1);
		expect(issues[0].message).not.toContain('did you mean');
	});
});

describe('suggestAccount', () => {
	const known = new Set(['Assets:Investments:Easybank:Giro-EUR', 'Assets:Cash']);

	it('returns undefined when no account is known', () => {
		expect(suggestAccount('Assets:Other', new Set())).toBeUndefined();
	});

	it('picks the nearest account for a moved account', () => {
		expect(suggestAccount('Assets:Investments:Bank:Easybank:Giro-EUR', known)).toBe(
			'Assets:Investments:Easybank:Giro-EUR'
		);
	});

	it('recomputes for a new account list instead of serving a stale cached suggestion', () => {
		const account = 'Assets:Investments:Brokerage';
		expect(suggestAccount(account, new Set(['Assets:Investment:Brokerage']))).toBe(
			'Assets:Investment:Brokerage'
		);
		// a new list (ledger reload) must not hit the previous list's cache
		expect(suggestAccount(account, new Set(['Liabilities:CreditCard']))).toBeUndefined();
	});
});
