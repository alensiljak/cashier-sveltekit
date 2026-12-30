/*
    Tests for the N26 config migration (n26.ts migrateN26Config): the deprecated
    isinToSymbol map becomes symbols entries on load, and the legacy
    dividendAccount/dividendPayee move to the shared base fields (or drop when
    equal to the built-in default).
*/
import { describe, expect, it } from 'vitest';
import { migrateN26Config, n26BuiltInDefaults, type N26Config } from '../../src/lib/importers/n26';

describe('migrateN26Config', () => {
	it('passes configs without isinToSymbol through unchanged', () => {
		const config: N26Config = { account: 'Assets:Bank:N26', symbols: [['VWRL', 'IE00BZ163M45']] };
		expect(migrateN26Config(config)).toBe(config);
	});

	it('converts isinToSymbol entries to symbols entries and drops the old field', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			isinToSymbol: { IE00BZ163M45: 'VWRL', IE00B3VVMM84: 'VWCE.DE' }
		});
		expect(migrated.isinToSymbol).toBeUndefined();
		expect(migrated.symbols).toEqual([
			['VWRL', 'IE00BZ163M45'],
			['VWCE.DE', 'IE00B3VVMM84']
		]);
		expect(migrated.account).toBe('Assets:Bank:N26');
	});

	it('keeps existing symbols entries and appends the migrated ones', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			symbols: [['VGEB.DE', 'IE00BKM4GZ66']],
			isinToSymbol: { IE00BZ163M45: 'VWRL' }
		});
		expect(migrated.symbols).toEqual([
			['VGEB.DE', 'IE00BKM4GZ66'],
			['VWRL', 'IE00BZ163M45']
		]);
	});

	it('is idempotent', () => {
		const once = migrateN26Config({
			account: 'Assets:Bank:N26',
			isinToSymbol: { IE00BZ163M45: 'VWRL' }
		});
		expect(migrateN26Config(once)).toBe(once);
	});
});

describe('migrateN26Config, ISIN present in both formats', () => {
	it('does not migrate an ISIN already in symbols, so the pair cannot become ambiguous', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			symbols: [['VWRL', 'IE00BZ163M45']],
			isinToSymbol: { IE00BZ163M45: 'VWRL', IE00B3VVMM84: 'VWCE.DE' }
		});
		expect(migrated.isinToSymbol).toBeUndefined();
		expect(migrated.symbols).toEqual([
			['VWRL', 'IE00BZ163M45'],
			['VWCE.DE', 'IE00B3VVMM84']
		]);
	});
});

describe('migrateN26Config, legacy dividendAccount/dividendPayee', () => {
	it('drops a dividendAccount equal to the built-in default, so common defaults apply', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			dividendAccount: n26BuiltInDefaults.distribution
		});
		expect(migrated.dividendAccount).toBeUndefined();
		expect(migrated.distributionAccount).toBeUndefined();
	});

	it('moves a custom dividendAccount to distributionAccount and drops the old field', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			dividendAccount: 'Income:Custom:{symbol}'
		});
		expect(migrated.dividendAccount).toBeUndefined();
		expect(migrated.distributionAccount).toBe('Income:Custom:{symbol}');
	});

	it('keeps an existing distributionAccount over the legacy dividendAccount', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			distributionAccount: 'Income:New:{symbol}',
			dividendAccount: 'Income:Old:{symbol}'
		});
		expect(migrated.dividendAccount).toBeUndefined();
		expect(migrated.distributionAccount).toBe('Income:New:{symbol}');
	});

	it('drops a dividendPayee equal to the default template', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			dividendPayee: '{symbol} distribution'
		});
		expect(migrated.dividendPayee).toBeUndefined();
		expect(migrated.distributionPayee).toBeUndefined();
	});

	it('moves a custom dividendPayee to distributionPayee and drops the old field', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			dividendPayee: 'Dividend: {symbol}'
		});
		expect(migrated.dividendPayee).toBeUndefined();
		expect(migrated.distributionPayee).toBe('Dividend: {symbol}');
	});

	it('keeps an existing distributionPayee over the legacy dividendPayee', () => {
		const migrated = migrateN26Config({
			account: 'Assets:Bank:N26',
			distributionPayee: 'New {symbol}',
			dividendPayee: 'Old {symbol}'
		});
		expect(migrated.dividendPayee).toBeUndefined();
		expect(migrated.distributionPayee).toBe('New {symbol}');
	});

	it('migrates the legacy fields together with isinToSymbol, idempotently', () => {
		const once = migrateN26Config({
			account: 'Assets:Bank:N26',
			isinToSymbol: { IE00BZ163M45: 'VWRL' },
			dividendAccount: 'Income:Custom:{symbol}',
			dividendPayee: 'Dividend: {symbol}'
		});
		expect(once).toEqual({
			account: 'Assets:Bank:N26',
			symbols: [['VWRL', 'IE00BZ163M45']],
			distributionAccount: 'Income:Custom:{symbol}',
			distributionPayee: 'Dividend: {symbol}'
		});
		expect(migrateN26Config(once)).toBe(once);
	});
});
