import { describe, expect, it } from 'vitest';
import { buildAssetSlices, type AssetValueRow } from '#lib/utils/assetSlices';

describe('buildAssetSlices', () => {
	it('merges sub-accounts into one slice labeled with the second segment', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash:Bank', value: 500 },
			{ account: 'Assets:Cash:Wallet', value: 300 },
			{ account: 'Assets:Investments:Broker', value: 200 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(slices.map((s) => s.label)).toEqual(['Cash', 'Investments']);
		expect(slices.map((s) => s.value)).toEqual([800, 200]);
		expect(slices.map((s) => s.key)).toEqual(['Assets:Cash', 'Assets:Investments']);
		expect(total).toBe(1000);
	});

	it('sorts slices by value descending', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 100 },
			{ account: 'Assets:Investments', value: 500 },
			{ account: 'Assets:Property', value: 300 }
		];
		const { slices } = buildAssetSlices(rows);
		expect(slices.map((s) => s.value)).toEqual([500, 300, 100]);
		expect(slices.map((s) => s.label)).toEqual(['Investments', 'Property', 'Cash']);
	});

	it('groups a bare single-segment account under itself', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets', value: 50 },
			{ account: 'Assets:Cash', value: 100 }
		];
		const { slices } = buildAssetSlices(rows);
		const bare = slices.find((s) => s.key === 'Assets');
		expect(bare).toBeTruthy();
		expect(bare!.label).toBe('Assets');
		expect(bare!.value).toBe(50);
	});

	it('computes percents that sum to 100', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 100 },
			{ account: 'Assets:Investments', value: 300 }
		];
		const { slices } = buildAssetSlices(rows);
		expect(slices.reduce((sum, s) => sum + s.percent, 0)).toBeCloseTo(100);
		expect(slices[0].percent).toBeCloseTo(75);
		expect(slices[1].percent).toBeCloseTo(25);
	});

	it('marks every slice as hasChildren: false and isOther: false', () => {
		const rows: AssetValueRow[] = [{ account: 'Assets:Cash:Bank', value: 100 }];
		const { slices } = buildAssetSlices(rows);
		expect(slices.every((s) => !s.hasChildren && !s.isOther)).toBe(true);
	});

	it('yields no slices and total 0 for empty input, without division errors', () => {
		const { slices, total } = buildAssetSlices([]);
		expect(slices).toEqual([]);
		expect(total).toBe(0);
	});

	it('excludes zero-value accounts from slices and total', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 100 },
			{ account: 'Assets:Empty', value: 0 },
			{ account: 'Assets:Investments', value: 300 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(slices.map((s) => s.label)).toEqual(['Investments', 'Cash']);
		expect(slices.find((s) => s.key === 'Assets:Empty')).toBeUndefined();
		expect(total).toBe(400);
	});

	it('excludes negative-value accounts from slices and total', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 500 },
			{ account: 'Assets:Overdraft', value: -200 },
			{ account: 'Assets:Investments', value: 300 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(slices.map((s) => s.label)).toEqual(['Cash', 'Investments']);
		expect(slices.find((s) => s.key === 'Assets:Overdraft')).toBeUndefined();
		expect(total).toBe(800);
	});

	it('yields no slices and total 0 when all values are zero', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 0 },
			{ account: 'Assets:Investments', value: 0 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(slices).toEqual([]);
		expect(total).toBe(0);
	});

	it('computes percents against shown slices only, summing to 100', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash', value: 100 },
			{ account: 'Assets:Overdraft', value: -50 },
			{ account: 'Assets:Investments', value: 300 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(total).toBe(400);
		expect(slices.reduce((sum, s) => sum + s.percent, 0)).toBeCloseTo(100);
		expect(slices[0].percent).toBeCloseTo(75);
		expect(slices[1].percent).toBeCloseTo(25);
	});

	it('nets sub-accounts before filtering: a group summing to zero gets no slice', () => {
		const rows: AssetValueRow[] = [
			{ account: 'Assets:Cash:Bank', value: 100 },
			{ account: 'Assets:Cash:Wallet', value: -100 },
			{ account: 'Assets:Investments', value: 200 }
		];
		const { slices, total } = buildAssetSlices(rows);
		expect(slices.map((s) => s.label)).toEqual(['Investments']);
		expect(total).toBe(200);
	});
});
