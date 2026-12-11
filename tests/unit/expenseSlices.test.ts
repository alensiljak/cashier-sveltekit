import { describe, expect, it } from 'vitest';
import {
	MAX_SLICES,
	OTHER_KEY,
	accountsPattern,
	buildTree,
	getSliceView,
	type ExpenseRow
} from '#lib/utils/expenseSlices';

const rows: ExpenseRow[] = [
	{ account: 'Expenses:Food:Groceries', number: 90 },
	{ account: 'Expenses:Food:Eating-Out', number: 30 },
	{ account: 'Expenses:Transport', number: 40 },
	{ account: 'Expenses:Fees:Bank', number: 3 }
];

const labels = (v: ReturnType<typeof getSliceView>) => v.slices.map((s) => s.label);

describe('level 2 (default)', () => {
	const tree = buildTree(rows);

	it('aggregates sub-accounts into second-level slices, largest first', () => {
		const v = getSliceView(tree, []);
		expect(labels(v)).toEqual(['Food', 'Transport', 'Fees']);
		expect(v.slices.map((s) => s.value)).toEqual([120, 40, 3]);
		expect(v.total).toBe(163);
		expect(v.slices[0].percent).toBeCloseTo((120 / 163) * 100);
	});

	it('marks which slices can be drilled into', () => {
		const v = getSliceView(tree, []);
		expect(v.slices.map((s) => s.hasChildren)).toEqual([true, false, true]);
	});

	it('drills into a category and labels children relative to it', () => {
		const v = getSliceView(tree, ['Expenses:Food']);
		expect(labels(v)).toEqual(['Groceries', 'Eating-Out']);
		expect(v.total).toBe(120);
		expect(v.crumbs.map((c) => c.label)).toEqual(['Expenses', 'Food']);
		expect(v.crumbs[1].path).toEqual(['Expenses:Food']);
	});

	it("lists a parent's own postings as a separate slice", () => {
		const t = buildTree([...rows, { account: 'Expenses:Food', number: 10 }]);
		const v = getSliceView(t, ['Expenses:Food']);
		expect(labels(v)).toEqual(['Groceries', 'Eating-Out', 'Food (direct)']);
		expect(v.total).toBe(130);
	});

	it('falls back to the deepest available level when a category has no sub-accounts', () => {
		const v = getSliceView(tree, ['Expenses:Transport']);
		// Transport is a leaf: cannot drill, path is cut short and the top level shows.
		expect(v.path).toEqual([]);
		expect(labels(v)).toEqual(['Food', 'Transport', 'Fees']);
	});

	it('ignores a stale path', () => {
		const v = getSliceView(tree, ['Expenses:Gone', 'Expenses:Food']);
		expect(v.path).toEqual([]);
	});

	it('is empty when there are no expenses', () => {
		const v = getSliceView(buildTree([]), []);
		expect(v.slices).toEqual([]);
		expect(v.total).toBe(0);
	});

	it('leaves out categories netted to zero or below', () => {
		const t = buildTree([
			{ account: 'Expenses:A', number: 10 },
			{ account: 'Expenses:B', number: -5 }
		]);
		expect(labels(getSliceView(t, []))).toEqual(['A']);
	});
});

describe('accounts for the transactions link', () => {
	it('lists every account at the level, including those folded into Other', () => {
		const many: ExpenseRow[] = Array.from({ length: MAX_SLICES + 2 }, (_, i) => ({
			account: `Expenses:Cat${i + 1}`,
			number: 100 - i
		}));
		const tree = buildTree(many);
		const top = getSliceView(tree, []);
		expect(top.slices).toHaveLength(MAX_SLICES);
		expect(top.accounts).toHaveLength(MAX_SLICES + 2);
		expect(getSliceView(tree, [OTHER_KEY]).accounts).toEqual([
			'Expenses:Cat8',
			'Expenses:Cat9',
			'Expenses:Cat10'
		]);
	});

	it('covers the drilled category', () => {
		expect(getSliceView(buildTree(rows), ['Expenses:Food']).accounts.sort()).toEqual([
			'Expenses:Food:Eating-Out',
			'Expenses:Food:Groceries'
		]);
	});

	it('builds a pattern matching the accounts and their sub-accounts only', () => {
		const re = new RegExp(accountsPattern(['Expenses:Tax', 'Expenses:Food:Groceries']));
		expect(re.test('Expenses:Tax')).toBe(true);
		expect(re.test('Expenses:Tax:Income')).toBe(true);
		expect(re.test('Expenses:Food:Groceries')).toBe(true);
		expect(re.test('Expenses:Taxi')).toBe(false);
		expect(re.test('Expenses:Food:Eating-Out')).toBe(false);
		expect(accountsPattern([])).toBe('');
	});
});

describe('depth "all"', () => {
	it('lists individual accounts, labelled relative to the root', () => {
		const v = getSliceView(buildTree(rows), [], 'all');
		expect(labels(v)).toEqual(['Food:Groceries', 'Transport', 'Food:Eating-Out', 'Fees:Bank']);
		expect(v.slices.every((s) => !s.hasChildren)).toBe(true);
	});
});

describe('"Other" group', () => {
	const many = (n: number): ExpenseRow[] =>
		Array.from({ length: n }, (_, i) => ({ account: `Expenses:Cat${i + 1}`, number: 100 - i }));

	it('does not appear when everything fits, however small a slice is', () => {
		const t = buildTree([
			{ account: 'Expenses:Big', number: 98 },
			{ account: 'Expenses:Small', number: 2 }
		]);
		const v = getSliceView(t, []);
		expect(labels(v)).toEqual(['Big', 'Small']);
		expect(v.slices.some((s) => s.isOther)).toBe(false);
	});

	it('does not appear at exactly the maximum', () => {
		const v = getSliceView(buildTree(many(MAX_SLICES)), []);
		expect(v.slices).toHaveLength(MAX_SLICES);
		expect(v.slices.some((s) => s.isOther)).toBe(false);
	});

	it('folds the smallest into one slice so the donut shows the maximum', () => {
		const v = getSliceView(buildTree(many(MAX_SLICES + 2)), []);
		expect(v.slices).toHaveLength(MAX_SLICES);
		const other = v.slices.at(-1)!;
		expect(other).toMatchObject({
			key: OTHER_KEY,
			label: 'Other',
			isOther: true,
			hasChildren: true
		});
		// 10 categories worth 100..91: the largest 7 are shown, the 3 smallest (93, 92, 91) fold.
		expect(other.value).toBe(93 + 92 + 91);
		expect(v.total).toBe(many(MAX_SLICES + 2).reduce((s, r) => s + r.number, 0));
	});

	it('opens to show the folded members, unfolded', () => {
		const v = getSliceView(buildTree(many(MAX_SLICES + 2)), [OTHER_KEY]);
		expect(labels(v)).toEqual(['Cat8', 'Cat9', 'Cat10']);
		expect(v.crumbs.map((c) => c.label)).toEqual(['Expenses', 'Other']);
		expect(v.total).toBe(93 + 92 + 91);
		expect(v.slices.some((s) => s.isOther)).toBe(false);
	});

	it('applies the same rule inside Other when it is still too full', () => {
		const v = getSliceView(buildTree(many(MAX_SLICES * 2 + 2)), [OTHER_KEY]);
		expect(v.slices).toHaveLength(MAX_SLICES);
		expect(v.slices.at(-1)!.isOther).toBe(true);
	});

	it('is relative to the current level after drilling', () => {
		const food: ExpenseRow[] = Array.from({ length: MAX_SLICES + 1 }, (_, i) => ({
			account: `Expenses:Food:F${i + 1}`,
			number: 10 - i * 0.5
		}));
		const t = buildTree([...food, { account: 'Expenses:Transport', number: 1000 }]);
		// At the top there are two items, so no Other; inside Food there are 9, so there is.
		expect(getSliceView(t, []).slices.some((s) => s.isOther)).toBe(false);
		const inFood = getSliceView(t, ['Expenses:Food']);
		expect(inFood.slices).toHaveLength(MAX_SLICES);
		expect(inFood.slices.at(-1)!.isOther).toBe(true);
		const foodTotal = food.reduce((s, r) => s + r.number, 0);
		expect(inFood.total).toBeCloseTo(foodTotal);
		expect(inFood.slices.reduce((s, x) => s + x.percent, 0)).toBeCloseTo(100);
	});

	it('can drill into a category inside Other', () => {
		const rowsWithChildren = [
			...many(MAX_SLICES + 1),
			{ account: `Expenses:Cat${MAX_SLICES + 1}:Sub`, number: 1 }
		];
		// 9 categories, so Cat9 (the smallest, now also with a sub-account) folds into Other.
		const t = buildTree(rowsWithChildren);
		const view = getSliceView(t, [OTHER_KEY, `Expenses:Cat${MAX_SLICES + 1}`]);
		expect(view.path).toEqual([OTHER_KEY, `Expenses:Cat${MAX_SLICES + 1}`]);
		expect(view.crumbs.map((c) => c.label)).toEqual(['Expenses', 'Other', `Cat${MAX_SLICES + 1}`]);
	});
});
