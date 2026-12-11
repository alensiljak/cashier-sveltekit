/**
 * Expense donut slice model: rolls per-account totals into an account tree and answers
 * "what slices does the donut show for this drill path?" as a pure function, so drilling and
 * switching depth never need a re-query.
 *
 * Terms:
 * - depth `2` (default): the top level lists the children of the root (`Expenses:Food`, ...),
 *   each carrying the sum of its sub-accounts. depth `'all'`: the top level lists individual
 *   accounts (leaves), flattened.
 * - drill path: account names the user descended through, optionally ending in or containing
 *   OTHER_KEY when they opened an "Other" group. Independent of depth.
 * - "Other": only when a level has more than MAX_SLICES items; the smallest fold into one
 *   slice so the donut shows exactly MAX_SLICES. Opening it lists the folded members (and
 *   the same rule applies to them again if there are still too many).
 */

/** Maximum number of slices shown for one level, including an "Other" slice if present. */
export const MAX_SLICES = 8;

/** Path segment standing for an "Other" group (never a valid account name). */
export const OTHER_KEY = '__other__';

export interface ExpenseRow {
	account: string;
	number: number;
}

interface TreeNode {
	/** Full account name, e.g. "Expenses:Food". */
	name: string;
	/** Postings directly on this account (not on sub-accounts). */
	own: number;
	children: Map<string, TreeNode>;
}

export interface Slice {
	/** Account name, or OTHER_KEY for the grouped slice. */
	key: string;
	label: string;
	value: number;
	/** Share of the level total, 0-100. */
	percent: number;
	/** Whether tapping drills deeper (true for "Other" and accounts with sub-accounts). */
	hasChildren: boolean;
	isOther: boolean;
}

export interface Crumb {
	label: string;
	/** Drill path that shows this crumb's level. */
	path: string[];
}

export interface SliceView {
	slices: Slice[];
	total: number;
	crumbs: Crumb[];
	/** The part of the requested path that could be resolved (stale paths are cut short). */
	path: string[];
	/** Every account at this level, including those folded into "Other". */
	accounts: string[];
}

interface Item {
	key: string;
	label: string;
	value: number;
	node: TreeNode | null;
}

export type ExpenseTree = TreeNode;

const sumNode = (n: TreeNode): number => {
	let total = n.own;
	for (const c of n.children.values()) total += sumNode(c);
	return total;
};

const lastSegment = (name: string) => name.slice(name.lastIndexOf(':') + 1);

/** Builds the account tree from per-account totals; the root is the first path segment. */
export function buildTree(rows: ExpenseRow[], rootName = 'Expenses'): ExpenseTree {
	const root: TreeNode = { name: rootName, own: 0, children: new Map() };
	for (const { account, number } of rows) {
		const parts = account.split(':');
		if (parts[0] !== rootName) continue;
		let node = root;
		for (let i = 1; i < parts.length; i++) {
			const name = parts.slice(0, i + 1).join(':');
			let child = node.children.get(name);
			if (!child) {
				child = { name, own: 0, children: new Map() };
				node.children.set(name, child);
			}
			node = child;
		}
		node.own += number;
	}
	return root;
}

/** The items listed when looking inside `node`: its sub-accounts plus its own postings. */
function childItems(node: TreeNode): Item[] {
	const items: Item[] = [...node.children.values()].map((c) => ({
		key: c.name,
		label: c.name.slice(node.name.length + 1),
		value: sumNode(c),
		node: c
	}));
	if (node.own !== 0 && node.children.size > 0) {
		items.push({
			key: node.name,
			label: `${lastSegment(node.name)} (direct)`,
			value: node.own,
			node: null
		});
	}
	return items;
}

/** Every account with postings, flattened (depth "all"), labelled relative to `base`. */
function flattenItems(base: TreeNode): Item[] {
	const items: Item[] = [];
	const walk = (n: TreeNode) => {
		if (n.own !== 0) {
			const label =
				n === base ? `${lastSegment(n.name)} (direct)` : n.name.slice(base.name.length + 1);
			items.push({ key: n.name, label, value: n.own, node: null });
		}
		for (const c of n.children.values()) walk(c);
	};
	walk(base);
	return items;
}

/** Splits items (sorted largest first) into the shown ones and the ones folded into "Other". */
function fold(items: Item[]): { shown: Item[]; rest: Item[] } {
	const sorted = [...items].sort((a, b) => b.value - a.value);
	if (sorted.length <= MAX_SLICES) return { shown: sorted, rest: [] };
	return { shown: sorted.slice(0, MAX_SLICES - 1), rest: sorted.slice(MAX_SLICES - 1) };
}

/**
 * The slices to show for `path` at the given depth. Non-positive items (refunds netting a
 * category below zero) cannot be drawn and are left out of the level.
 */
export function getSliceView(tree: ExpenseTree, path: string[], depth: 2 | 'all' = 2): SliceView {
	let items = (depth === 'all' ? flattenItems(tree) : childItems(tree)).filter((i) => i.value > 0);
	const crumbs: Crumb[] = [{ label: tree.name, path: [] }];
	const resolved: string[] = [];

	for (const key of path) {
		let next: Item[] | undefined;
		let label: string;
		if (key === OTHER_KEY) {
			const { rest } = fold(items);
			if (rest.length === 0) break;
			next = rest;
			label = 'Other';
		} else {
			const item = items.find((i) => i.key === key);
			if (!item?.node || item.node.children.size === 0) break;
			next = childItems(item.node).filter((i) => i.value > 0);
			label = lastSegment(key);
		}
		items = next;
		resolved.push(key);
		crumbs.push({ label, path: [...resolved] });
	}

	const { shown, rest } = fold(items);
	const total = items.reduce((s, i) => s + i.value, 0);
	const toSlice = (i: Item): Slice => ({
		key: i.key,
		label: i.label,
		value: i.value,
		percent: total > 0 ? (i.value / total) * 100 : 0,
		hasChildren: !!i.node && i.node.children.size > 0,
		isOther: false
	});
	const slices = shown.map(toSlice);
	if (rest.length > 0) {
		const value = rest.reduce((s, i) => s + i.value, 0);
		slices.push({
			key: OTHER_KEY,
			label: 'Other',
			value,
			percent: total > 0 ? (value / total) * 100 : 0,
			hasChildren: true,
			isOther: true
		});
	}
	return { slices, total, crumbs, path: resolved, accounts: [...new Set(items.map((i) => i.key))] };
}

/**
 * A search pattern (regex, as the account filters use) matching every listed account and its
 * sub-accounts, e.g. `^(Expenses:Food|Expenses:Tax)(:|$)`. Account names are letters, digits,
 * dashes and colons, so they need no regex escaping. Empty string when there are none.
 */
export function accountsPattern(accounts: string[]): string {
	if (accounts.length === 0) return '';
	return `^(${accounts.join('|')})(:|$)`;
}
