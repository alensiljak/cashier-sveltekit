/**
 * IBKR `<CashTransaction>` rows to transactions: deposits, dividends and fund distributions with
 * their withholding tax, fees and broker interest.
 *
 * Ported from the Python importer. Differences, on purpose:
 * - all distributions are income (no separate interest account);
 * - an unknown security falls back to the ISIN (a row without one to its ticker),
 *   flags the transaction `!` and warns, instead of raising — the unified
 *   distribution-resolution rule;
 * - an unrecognized row type creates nothing and warns;
 * - the date of a withholding-tax reversal is kept as transaction metadata `tax-reversal-date`.
 * - distributions carry the `isin` metadata (the unified stamping rule); previously
 *   IBKR kept the ISIN in the review details only.
 */
import { Posting, Xact } from '#lib/data/model';
import { Dec } from '#lib/utils/decimal';
import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
import type { AccountRole } from '#lib/accountResolution/resolution';
import type { CommonDefaults } from '#lib/accountResolution/defaults';
import { resolveDistribution } from '../distribution';
import type { ImportedXact } from '../types';
import { fillTemplateOr } from '../templates';
import { ibkrCashAccount, ibkrFieldDefaults, type IbkrConfig } from './config';
import { isoDate, type CashTransactionRow } from './flexXml';
import type { SymbolMap } from '../symbols';

const TYPE = {
	deposit: 'Deposits/Withdrawals',
	interestReceived: 'Broker Interest Received',
	interestPaid: 'Broker Interest Paid',
	fees: 'Other Fees',
	commissionAdjustment: 'Commission Adjustments',
	dividend: 'Dividends',
	paymentInLieu: 'Payment In Lieu Of Dividends',
	withholdingTax: 'Withholding Tax'
} as const;

export interface CashEnv {
	config: IbkrConfig;
	symbols: SymbolMap;
	/** Book symbol -> `distribution` metadata of its commodity. */
	distributionKinds?: Record<string, string>;
	/** Commodity symbol -> accounts with an open position (holdings heuristic). */
	openPositions?: Map<string, string[]>;
	/** The broker's root account, scoping the holdings heuristic. */
	accountRoot?: string;
	/** The common account-resolution defaults (middle resolution layer). */
	commonDefaults?: CommonDefaults;
	/** The provider's built-in default templates (layer below the common defaults). */
	builtInDefaults?: Partial<Record<AccountRole, string>>;
	/** The open account names, for existence checking of resolved accounts. */
	accountNames?: string[];
	warnings: string[];
}

interface DraftPosting {
	account: string;
	amount: Dec;
	currency: string;
	/** A tax reversal is never summed with other postings of the same account. */
	reversal?: boolean;
}

interface Draft {
	date: string;
	payee: string;
	note: string;
	flag: string;
	postings: DraftPosting[];
	details: [string, string][];
	matchText: string[];
	/** Set on dividends and withholding tax, which are merged per (date, payee, kind). */
	merge?: { kind: string; isDividend: boolean };
	reversalDates: string[];
	/** Transaction metadata from the shared mapping (e.g. the isin stamp). */
	meta: Record<string, string>;
}

function posting(account: string, amount: Dec, currency: string, reversal?: boolean): DraftPosting {
	return { account, amount, currency, reversal };
}

function cashAccount(env: CashEnv, currency: string): string {
	return ibkrCashAccount(env.config, env, currency);
}

/** The description of a dividend row without the leading `SYMBOL(ISIN) CASH DIVIDEND `. */
export function groomDividendDescription(text: string | undefined): string {
	if (!text) return '';
	const parts = text.split(' ');
	const at = parts.indexOf('DIVIDEND');
	return at < 0 ? text : parts.slice(at + 1).join(' ');
}

function baseDraft(row: CashTransactionRow, payee: string, note: string): Draft {
	const details: [string, string][] = [];
	if (row.description) details.push(['IB description', row.description]);
	if (row.dateTime && isoDate(row.dateTime) !== isoDate(row.reportDate)) {
		details.push(['Value date', isoDate(row.dateTime)]);
	}
	return {
		date: isoDate(row.reportDate),
		payee,
		note,
		flag: '*',
		postings: [],
		details,
		matchText: [payee, note].filter(Boolean),
		reversalDates: [],
		meta: {}
	};
}

function deposit(row: CashTransactionRow, env: CashEnv): Draft {
	const amount = Dec.parse(row.amount);
	const draft = baseDraft(row, `IB ${row.currency} Deposit`, '');
	let counter = env.config.transferAccounts[row.currency];
	if (!counter) {
		counter = PLACEHOLDER_ACCOUNT;
		draft.flag = '!';
		env.warnings.push(
			`No transfer account is configured for ${row.currency}; the deposit of ${row.amount} on ${draft.date} is left on the placeholder account.`
		);
	}
	draft.postings = [
		posting(cashAccount(env, row.currency), amount, row.currency),
		posting(counter, amount.neg(), row.currency)
	];
	return draft;
}

function brokerInterest(row: CashTransactionRow, env: CashEnv): Draft {
	const amount = Dec.parse(row.amount);
	const draft = baseDraft(row, 'Interactive Brokers', row.description ?? '');
	// Interest received and paid are booked on the same account.
	draft.postings = [
		posting(cashAccount(env, row.currency), amount, row.currency),
		posting(
			fillTemplateOr(
				env.config.brokerInterestAccount,
				{ currency: row.currency, broker: env.config.brokerName },
				ibkrFieldDefaults.brokerInterestAccount
			),
			amount.neg(),
			row.currency
		)
	];
	return draft;
}

function fee(row: CashTransactionRow, env: CashEnv): Draft {
	const amount = Dec.parse(row.amount);
	const text = row.description ?? '';
	const month = /\w{3} \d{4}/.exec(text)?.[0];
	const note = month ? `Fee ${row.currency} ${month}` : text;
	const draft = baseDraft(row, 'IB Commission Adjustment', note);
	draft.postings = [
		posting(
			fillTemplateOr(
				env.config.feesAccount,
				{ currency: row.currency, broker: env.config.brokerName },
				ibkrFieldDefaults.feesAccount
			),
			amount.neg(),
			row.currency
		),
		posting(cashAccount(env, row.currency), amount, row.currency)
	];
	return draft;
}

function distribution(row: CashTransactionRow, env: CashEnv): Draft {
	const amount = Dec.parse(row.amount);
	const isTax = row.type === TYPE.withholdingTax;

	// The shared pipeline: symbol resolution, unknown/ambiguous handling with the
	// unified warnings, flag, payee, account derivation and the isin metadata.
	// Tax rows book on the withholding tax account via incomeRole; IBKR keeps
	// their merging into the dividend below.
	const result = resolveDistribution(
		{
			isin: row.isin,
			symbol: row.symbol,
			amount: amount.toNumber(),
			currency: row.currency,
			date: isoDate(row.reportDate),
			note: groomDividendDescription(row.description),
			incomeRole: isTax ? 'withholdingTax' : undefined
		},
		env.config,
		env,
		env.warnings
	);

	const draft = baseDraft(row, result.xact.payee ?? '', result.xact.note ?? '');
	draft.flag = result.xact.flag ?? '*';
	draft.meta = { ...result.xact.meta };
	if (row.isin) draft.details.push(['ISIN', row.isin]);
	draft.matchText.unshift(result.symbol);

	// Tax is merged with regular dividends, so the kind of a tax row is "Dividends".
	// A tax refund (positive amount) is the base of a merged group, as a dividend would be.
	const reversal = isTax && amount.sign > 0;
	draft.merge = {
		kind: isTax ? TYPE.dividend : row.type,
		isDividend: !isTax || reversal
	};
	draft.postings = result.xact.postings.map((p, i) =>
		posting(p.account, Dec.parse(String(p.amount ?? 0)), p.currency, reversal && i === 1)
	);
	if (reversal && row.dateTime) draft.reversalDates.push(isoDate(row.dateTime));
	return draft;
}

/**
 * Merges dividends with their withholding tax, per (date, payee, kind). A group is merged only if
 * it has a dividend (or a tax refund) to merge into. Postings of the same account are summed,
 * except tax reversals, which stay visible as separate postings.
 */
function mergeDistributions(drafts: Draft[]): Draft[] {
	const groups = new Map<string, Draft[]>();
	for (const d of drafts) {
		if (!d.merge) continue;
		const key = JSON.stringify([d.date, d.payee, d.merge.kind]);
		groups.set(key, [...(groups.get(key) ?? []), d]);
	}

	const removed = new Set<Draft>();
	for (const group of groups.values()) {
		if (group.length < 2) continue;
		const base = group.find((d) => d.merge!.isDividend);
		if (!base) continue;

		for (const other of group) {
			if (other === base) continue;
			// A merged tax row keeps its `!` flag (e.g. an unresolved tax account):
			// merging must not clear it and hide the placeholder posting.
			if (other.flag === '!') base.flag = '!';
			base.postings.push(...other.postings);
			base.reversalDates.push(...other.reversalDates);
			for (const detail of other.details) {
				if (!base.details.some(([k, v]) => k === detail[0] && v === detail[1])) {
					base.details.push(detail);
				}
			}
			removed.add(other);
		}

		const summed = new Map<string, DraftPosting>();
		const reversals: DraftPosting[] = [];
		for (const p of base.postings) {
			if (p.reversal) {
				reversals.push(p);
				continue;
			}
			const key = JSON.stringify([p.account, p.currency]);
			const existing = summed.get(key);
			if (existing) existing.amount = existing.amount.add(p.amount);
			else summed.set(key, { ...p });
		}
		base.postings = [...summed.values(), ...reversals];
	}
	return drafts.filter((d) => !removed.has(d));
}

function toImported(draft: Draft): ImportedXact {
	const xact = new Xact();
	xact.date = draft.date;
	xact.payee = draft.payee;
	xact.note = draft.note;
	xact.flag = draft.flag;
	Object.assign(xact.meta, draft.meta);
	const dates = [...new Set(draft.reversalDates)];
	if (dates.length > 0) xact.meta['tax-reversal-date'] = dates.join(', ');
	xact.postings = draft.postings.map((p) => {
		const posting = new Posting();
		posting.account = p.account;
		posting.amount = p.amount.toNumber();
		posting.currency = p.currency;
		return posting;
	});
	return { xact, details: draft.details, matchText: draft.matchText };
}

/** Transactions for all cash rows of the statement. */
export function cashTransactions(rows: CashTransactionRow[], env: CashEnv): ImportedXact[] {
	const drafts: Draft[] = [];
	for (const row of rows) {
		switch (row.type) {
			case TYPE.deposit:
				drafts.push(deposit(row, env));
				break;
			case TYPE.interestReceived:
			case TYPE.interestPaid:
				drafts.push(brokerInterest(row, env));
				break;
			case TYPE.fees:
			case TYPE.commissionAdjustment:
				drafts.push(fee(row, env));
				break;
			case TYPE.dividend:
			case TYPE.paymentInLieu:
			case TYPE.withholdingTax:
				drafts.push(distribution(row, env));
				break;
			default:
				env.warnings.push(
					`Cash transaction type "${row.type}" is not supported yet; skipped ${row.amount} ${row.currency} on ${row.reportDate}.`
				);
		}
	}
	return mergeDistributions(drafts).map(toImported);
}
