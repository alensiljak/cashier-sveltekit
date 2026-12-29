/**
 * Builds a security Buy trade draft from guided-form inputs.
 *
 * Pure module (no services, no stores) so the generated shape is unit-testable.
 * The draft is balanced by construction: the shares leg carries the chosen
 * annotation (`@` price or `{}` cost), an optional fee leg is a positive debit
 * (expenses are debits), and the cash leg's amount is left blank in the
 * annotation currency so the ledger auto-balances it to -(qty × price + fee).
 * The builder never multiplies — the ledger engine stays the single source of
 * truth for balancing, same philosophy as elideMirroredAmount.
 */
import { Posting, Xact } from '#lib/data/model';

/** `@` price (no cost basis) or `{` cost (cost basis, the default). */
export type AnnotationStyle = '@' | '{';

export interface BuyTradeInput {
	/** ISO date (YYYY-MM-DD). */
	date: string;
	payee?: string;
	note?: string;
	/** The shares account, e.g. Assets:Invest:ETF. */
	securityAccount: string;
	/** The commodity symbol, e.g. VGEB.DE. */
	commodity: string;
	/** The cash account the purchase is paid from. */
	cashAccount: string;
	quantity: number;
	/** Price per share. */
	price: number;
	/** The annotation currency — also the fee and cash-leg currency. */
	priceCurrency: string;
	annotationStyle: AnnotationStyle;
	/** Optional fee; a leg is generated only when fee > 0 and feeAccount is set. */
	fee?: number;
	feeAccount?: string;
}

export function buildBuyTrade(input: BuyTradeInput): Xact {
	const tx = new Xact();
	tx.date = input.date;
	tx.payee = input.payee ?? '';
	tx.note = input.note ?? '';
	tx.flag = '*';

	const shares = new Posting();
	shares.account = input.securityAccount;
	shares.amount = input.quantity;
	shares.currency = input.commodity;
	if (input.annotationStyle === '@') {
		shares.priceAmount = input.price;
		shares.priceCurrency = input.priceCurrency;
	} else {
		shares.costAmount = input.price;
		shares.costCurrency = input.priceCurrency;
	}
	tx.postings.push(shares);

	if (input.fee != null && input.fee > 0 && input.feeAccount) {
		const fee = new Posting();
		fee.account = input.feeAccount;
		fee.amount = input.fee;
		fee.currency = input.priceCurrency;
		tx.postings.push(fee);
	}

	const cash = new Posting();
	cash.account = input.cashAccount;
	// Amount deliberately blank: the ledger auto-balances this leg to
	// -(qty × price + fee) in the annotation currency.
	cash.currency = input.priceCurrency;
	tx.postings.push(cash);

	return tx;
}
