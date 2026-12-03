import type { DirectiveJson, PostingJson } from '@rustledger/wasm';
import type { Xact } from '#lib/data/model';
import { createParsedLedger, ensureInitialized, parseMultiFile } from '#lib/services/rustledger';
import { xactToBeancountText } from '#lib/utils/xactUtils';

const FILE = 'xacts.bean';
/** Booking does not depend on the date; a fixed one keeps the engine's date sort out of the mapping. */
const BOOKING_DATE = '2000-01-01';

/** A transaction the engine can fill: more than one posting, at least one without an amount. */
export function isBookable(tx: Xact): boolean {
	return (
		!tx.balanceAssertion && tx.postings.length > 1 && tx.postings.some((p) => p.amount == null)
	);
}

/**
 * Copy booked units onto the postings that had none. Copies nothing (returns false) when the
 * booked directive no longer lines up with the model — the posting count differs or an account
 * at the same index differs. Price, cost, costDate and meta of existing postings are never touched.
 */
export function copyElidedAmounts(tx: Xact, booked: PostingJson[]): boolean {
	if (booked.length !== tx.postings.length) return false;
	if (tx.postings.some((p, i) => (p.account || 'Expenses:Uncategorized') !== booked[i].account)) {
		return false;
	}
	tx.postings.forEach((p, i) => {
		const units = booked[i].units;
		if (p.amount != null || !units) return;
		const amount = Number(units.number);
		if (!Number.isFinite(amount)) return;
		p.amount = amount;
		if (!p.currency) p.currency = units.currency;
	});
	return true;
}

/** The text sent to the engine: the transaction with a neutral date and its index as the payee. */
function serialize(tx: Xact, index: number): string {
	return xactToBeancountText({ ...tx, date: BOOKING_DATE, payee: String(index), note: '' } as Xact);
}

function applyDirectives(targets: Xact[], directives: DirectiveJson[]): void {
	const booked = directives.filter((d) => d.type === 'transaction');
	for (const d of booked) {
		const tx = targets[Number(d.payee)];
		if (tx) copyElidedAmounts(tx, d.postings);
	}
}

async function bookOne(tx: Xact): Promise<void> {
	const ledger = createParsedLedger(serialize(tx, 0));
	if (!ledger) return;
	try {
		applyDirectives([tx], ledger.getDirectives() as DirectiveJson[]);
	} finally {
		ledger.free();
	}
}

/**
 * Fill the elided postings of `transactions` with the amounts the ledger engine books for them.
 * Mutates the transactions in place and returns the same array. Postings the engine cannot
 * resolve (e.g. an amount split across currencies) are left empty.
 */
export async function bookXacts(transactions: Xact[]): Promise<Xact[]> {
	const targets = transactions.filter(isBookable);
	if (targets.length === 0) return transactions;

	await ensureInitialized();

	if (targets.length === 1) {
		await bookOne(targets[0]);
		return transactions;
	}

	const result = parseMultiFile(
		{ [FILE]: targets.map((tx, i) => serialize(tx, i)).join('\n\n') },
		FILE
	);
	const directives = (result.ledger?.directives ?? []) as DirectiveJson[];
	const txCount = directives.filter((d) => d.type === 'transaction').length;

	if (result.errors.some((e) => e.phase === 'parse') || txCount !== targets.length) {
		// One malformed transaction makes the engine return the whole batch unbooked.
		// Book them one by one to isolate the offender.
		for (const tx of targets) await bookOne(tx);
		return transactions;
	}

	applyDirectives(targets, directives);
	return transactions;
}
