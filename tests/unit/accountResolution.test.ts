/*
    Tests for the shared account resolution (lib/accountResolution/resolution.ts):
    the three layers and their precedence, template filling, the book heuristics,
    existence in the results, and broker-name extraction and suggestion.
*/
import { describe, expect, it } from 'vitest';
import {
	extractBrokerNames,
	fillRoleTemplate,
	inferFeeAccount,
	resolveAccount,
	suggestBrokerName,
	type ResolveAccountInput
} from '#lib/accountResolution/resolution';

const ACCOUNTS = [
	'Assets:Investment:IB:Cash:EUR',
	'Assets:Investment:IB:Cash:USD',
	'Assets:Investment:IB:VGEB-DE',
	'Assets:Investment:IB:Fees',
	'Assets:Investment:Scalable:Cash:EUR',
	'Assets:Bank:N26',
	'Expenses:Investments:IB:Fees',
	'Income:Investments:Dividend:IB:VGEB-DE'
];

function input(partial: Partial<ResolveAccountInput>): ResolveAccountInput {
	return { brokerName: 'IB', role: 'cash', currency: 'EUR', ...partial };
}

describe('fillRoleTemplate', () => {
	it('fills broker, currency and symbol, sanitizing the symbol', () => {
		expect(
			fillRoleTemplate('Assets:Investment:{broker}:Cash:{currency}', {
				broker: 'IB',
				currency: 'EUR'
			})
		).toBe('Assets:Investment:IB:Cash:EUR');
		expect(
			fillRoleTemplate('Income:Investments:Dividend:{broker}:{symbol}', {
				broker: 'IB',
				symbol: 'VGEB.DE'
			})
		).toBe('Income:Investments:Dividend:IB:VGEB-DE');
	});

	it('returns undefined when a needed value was not supplied', () => {
		expect(
			fillRoleTemplate('Assets:Investment:{broker}:Cash:{currency}', { broker: 'IB' })
		).toBeUndefined();
		expect(
			fillRoleTemplate('Assets:Investment:{broker}:{symbol}', { broker: 'IB' })
		).toBeUndefined();
		expect(
			fillRoleTemplate('Assets:Investment:{broker}:Cash:{currency}', {
				broker: '',
				currency: 'EUR'
			})
		).toBeUndefined();
	});
});

describe('resolveAccount layers', () => {
	it('provider override wins over common defaults and heuristics', () => {
		const r = resolveAccount(
			input({
				providerOverrides: { cash: 'Assets:Bank:N26' },
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' }
			})
		);
		expect(r).toEqual({ account: 'Assets:Bank:N26', source: 'provider-override', exists: true });
	});

	it('common default applies when no override exists', () => {
		const r = resolveAccount(
			input({
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				book: { accountNames: ACCOUNTS }
			})
		);
		expect(r).toEqual({
			account: 'Assets:Investment:IB:Cash:EUR',
			source: 'common-default',
			exists: true
		});
	});

	it('heuristic applies when no template layer produces a value', () => {
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VGEB.DE',
				book: {
					accountNames: ACCOUNTS,
					brokerRoot: 'Assets:Investment:IB',
					openPositions: new Map([['VGEB.DE', ['Assets:Investment:IB:VGEB-DE']]])
				}
			})
		);
		expect(r).toEqual({
			account: 'Assets:Investment:IB:VGEB-DE',
			source: 'heuristic',
			exists: true
		});
	});

	it('a template that cannot be filled falls through to the next layer', () => {
		// No currency supplied: the {currency} template cannot fill, the heuristic decides.
		const r = resolveAccount(
			input({
				currency: undefined,
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' }
			})
		);
		// The cash heuristic also needs a currency, so nothing resolves.
		expect(r).toBeUndefined();
	});

	it('returns undefined when no layer produces a value', () => {
		expect(resolveAccount(input({ role: 'capitalGains' }))).toBeUndefined();
	});

	it('reports exists: false for a resolved account not open in the book (the N26 cash case)', () => {
		const r = resolveAccount(
			input({
				brokerName: 'N26',
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				book: { accountNames: ACCOUNTS }
			})
		);
		expect(r).toEqual({
			account: 'Assets:Investment:N26:Cash:EUR',
			source: 'common-default',
			exists: false
		});
	});

	it('leaves exists undefined when no account names were supplied', () => {
		const r = resolveAccount(input({ providerOverrides: { cash: 'Assets:Bank:N26' } }));
		expect(r).toEqual({
			account: 'Assets:Bank:N26',
			source: 'provider-override',
			exists: undefined
		});
	});

	it('built-in default applies below the common defaults and above the heuristics', () => {
		const builtInDefaults = { cash: 'Assets:Investment:IB:Cash:{currency}' };
		// No override, no common default: the built-in default wins over the heuristic.
		const r = resolveAccount(
			input({
				builtInDefaults,
				book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' }
			})
		);
		expect(r).toEqual({
			account: 'Assets:Investment:IB:Cash:EUR',
			source: 'built-in-default',
			exists: true
		});
		// A common default wins over the built-in default.
		const withCommon = resolveAccount(
			input({
				builtInDefaults,
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				book: { accountNames: ACCOUNTS }
			})
		);
		expect(withCommon?.source).toBe('common-default');
		// A provider override wins over both.
		const withOverride = resolveAccount(
			input({
				builtInDefaults,
				commonDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				providerOverrides: { cash: 'Assets:Bank:N26' }
			})
		);
		expect(withOverride?.source).toBe('provider-override');
	});

	it('an unfillable built-in template falls through to the heuristic', () => {
		const r = resolveAccount(
			input({
				builtInDefaults: { cash: 'Assets:Investment:{broker}:Cash:{currency}' },
				brokerName: '',
				book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' }
			})
		);
		expect(r?.source).toBe('heuristic');
	});
});

describe('security heuristic', () => {
	const positions = new Map([
		['VGEB.DE', ['Assets:Investment:IB:VGEB-DE']],
		['VETY.AS', ['Assets:Investment:Scalable:VETY-AS']]
	]);

	it('picks the listing held under the broker root', () => {
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VGEB.DE',
				book: {
					accountNames: ACCOUNTS,
					brokerRoot: 'Assets:Investment:IB',
					openPositions: positions
				}
			})
		);
		expect(r?.account).toBe('Assets:Investment:IB:VGEB-DE');
	});

	it('falls back to an account named after the symbol', () => {
		// Only one account carries the symbol as its last leg, so the tier decides.
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VGEB.DE',
				book: {
					accountNames: ACCOUNTS.filter((a) => !a.startsWith('Income:')),
					openPositions: new Map()
				}
			})
		);
		expect(r?.account).toBe('Assets:Investment:IB:VGEB-DE');
		expect(r?.source).toBe('heuristic');
	});

	it('decides nothing when two accounts are named after the symbol', () => {
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VGEB.DE',
				book: { accountNames: ACCOUNTS, openPositions: new Map() }
			})
		);
		expect(r).toBeUndefined();
	});

	it('falls back to held anywhere', () => {
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VETY.AS',
				book: { accountNames: [], openPositions: positions }
			})
		);
		expect(r?.account).toBe('Assets:Investment:Scalable:VETY-AS');
	});

	it('decides nothing when several candidates remain', () => {
		const r = resolveAccount(
			input({
				role: 'security',
				symbol: 'VGEB.DE',
				book: {
					accountNames: ACCOUNTS,
					openPositions: new Map([
						['VGEB.DE', ['Assets:Investment:IB:VGEB-DE', 'Assets:Other:VGEB-DE']]
					])
				}
			})
		);
		expect(r).toBeUndefined();
	});
});

describe('cash heuristic', () => {
	it("picks the broker's Cash:{currency} account under its root", () => {
		const r = resolveAccount(
			input({ book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' } })
		);
		expect(r).toEqual({
			account: 'Assets:Investment:IB:Cash:EUR',
			source: 'heuristic',
			exists: true
		});
	});

	it('still matches the legacy Cash-{currency} form as a lower tier', () => {
		const legacy = ACCOUNTS.map((a) => a.replace(':Cash:', ':Cash-'));
		const r = resolveAccount(
			input({ book: { accountNames: legacy, brokerRoot: 'Assets:Investment:IB' } })
		);
		expect(r).toEqual({
			account: 'Assets:Investment:IB:Cash-EUR',
			source: 'heuristic',
			exists: true
		});
	});

	it('prefers the Cash:{currency} form when both conventions exist', () => {
		const both = [...ACCOUNTS, 'Assets:Investment:IB:Cash-EUR'];
		const r = resolveAccount(
			input({ book: { accountNames: both, brokerRoot: 'Assets:Investment:IB' } })
		);
		expect(r?.account).toBe('Assets:Investment:IB:Cash:EUR');
	});

	it('decides nothing without a broker root or a matching account', () => {
		expect(resolveAccount(input({ book: { accountNames: ACCOUNTS } }))).toBeUndefined();
		expect(
			resolveAccount(
				input({
					currency: 'GBP',
					book: { accountNames: ACCOUNTS, brokerRoot: 'Assets:Investment:IB' }
				})
			)
		).toBeUndefined();
	});
});

describe('fees heuristic', () => {
	it('infers the fee account from past transactions with the broker', () => {
		const r = resolveAccount(
			input({
				role: 'fees',
				book: {
					accountNames: ACCOUNTS,
					pastFeeAccounts: new Map([
						['Expenses:Investments:IB:Fees', 3],
						['Expenses:Other', 1]
					])
				}
			})
		);
		expect(r?.account).toBe('Expenses:Investments:IB:Fees');
		expect(r?.source).toBe('heuristic');
	});

	it('falls back to a Fees account under the broker root on a history tie', () => {
		const r = resolveAccount(
			input({
				role: 'fees',
				book: {
					accountNames: ACCOUNTS,
					brokerRoot: 'Assets:Investment:IB',
					pastFeeAccounts: new Map([
						['Expenses:A', 2],
						['Expenses:B', 2]
					])
				}
			})
		);
		expect(r?.account).toBe('Assets:Investment:IB:Fees');
	});

	it('falls back to an Expenses account naming the broker', () => {
		const r = resolveAccount(input({ role: 'fees', book: { accountNames: ACCOUNTS } }));
		expect(r?.account).toBe('Expenses:Investments:IB:Fees');
	});

	it('matches whole account legs only, not substrings ("IB" vs "Expenses:Library")', () => {
		const r = resolveAccount(
			input({
				role: 'fees',
				book: { accountNames: ['Expenses:Library', 'Expenses:Investments:IB:Fees'] }
			})
		);
		expect(r?.account).toBe('Expenses:Investments:IB:Fees');
		const none = resolveAccount(
			input({ role: 'fees', book: { accountNames: ['Expenses:Library'] } })
		);
		expect(none).toBeUndefined();
	});

	it('infers nothing from an empty broker name', () => {
		const r = resolveAccount(
			input({
				role: 'fees',
				brokerName: '',
				book: { accountNames: ['Expenses:Library', 'Expenses:Fees'] }
			})
		);
		expect(r).toBeUndefined();
	});
});

describe('inferFeeAccount', () => {
	it('returns undefined for no history or a tied top count', () => {
		expect(inferFeeAccount(undefined)).toBeUndefined();
		expect(inferFeeAccount(new Map())).toBeUndefined();
		expect(
			inferFeeAccount(
				new Map([
					['Expenses:A', 2],
					['Expenses:B', 2]
				])
			)
		).toBeUndefined();
	});

	it('returns the unique most-used account', () => {
		expect(
			inferFeeAccount(
				new Map([
					['Expenses:A', 1],
					['Expenses:B', 4],
					['Expenses:C', 2]
				])
			)
		).toBe('Expenses:B');
	});
});

describe('extractBrokerNames', () => {
	it('extracts the leg after Assets:Investment:, deduplicated and sorted', () => {
		expect(extractBrokerNames(ACCOUNTS)).toEqual(['IB', 'Scalable']);
	});

	it('ignores accounts outside the parent and supports a custom parent', () => {
		expect(extractBrokerNames(['Assets:Bank:N26', 'Liabilities:Card'])).toEqual([]);
		expect(extractBrokerNames(['Assets:Bank:N26', 'Assets:Bank:ING'], 'Assets:Bank')).toEqual([
			'ING',
			'N26'
		]);
	});
});

describe('suggestBrokerName', () => {
	it('matches an importer id to a candidate, with hints for known importers', () => {
		expect(suggestBrokerName('ibkr', ['IB', 'Scalable'])).toBe('IB');
		expect(suggestBrokerName('scalable', ['IB', 'Scalable'])).toBe('Scalable');
		expect(suggestBrokerName('n26', ['IB', 'N26'])).toBe('N26');
	});

	it('returns undefined when no candidate matches', () => {
		expect(suggestBrokerName('ibkr', ['Scalable', 'Degiro'])).toBeUndefined();
		expect(suggestBrokerName('unknown', [])).toBeUndefined();
	});

	it('matches with special characters removed and case ignored', () => {
		expect(suggestBrokerName('n26', ['IB', 'N-26'])).toBe('N-26');
		expect(suggestBrokerName('n26', ['N 26'])).toBe('N 26');
		// Substring fallback still works on the normalized forms.
		expect(suggestBrokerName('scalable', ['Scalable-Capital'])).toBe('Scalable-Capital');
		expect(suggestBrokerName('ibkr', ['IBKR'])).toBe('IBKR');
	});
});
