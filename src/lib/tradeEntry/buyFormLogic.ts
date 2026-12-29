/**
 * Pure decisions for the guided Buy form (src/routes/tx/buy), extracted from
 * the page so they are unit-testable without components: which accounts the
 * pickers offer, how the commodity is derived from an account's holdings, and
 * what input is still missing before the draft can be confirmed.
 */

/** Account names under the root investment account: the root itself and its
 *  children — not sibling accounts that merely share a name prefix
 *  (`Assets:Inv` must not match `Assets:InvOther`). */
export function securityAccountChoices(
	names: string[],
	rootAccount: string | null | undefined
): string[] {
	if (!rootAccount) return [];
	return names.filter((n) => n === rootAccount || n.startsWith(`${rootAccount}:`));
}

/** Account names starting with a prefix (e.g. 'Assets:' for cash accounts). */
export function accountsWithPrefix(names: string[], prefix: string): string[] {
	return names.filter((n) => n.startsWith(prefix));
}

/**
 * The commodity symbol derived from an account's holdings: the single
 * non-operating-currency commodity with a non-zero balance, or '' when the
 * account holds none (first purchase) or several — the caller then shows the
 * explicit commodity picker.
 */
export function deriveCommodityFromHoldings(
	balances: Record<string, number> | undefined,
	operatingCurrencies: string[]
): string {
	const holdings = Object.entries(balances ?? {})
		.filter(([currency, amount]) => amount !== 0 && !operatingCurrencies.includes(currency))
		.map(([currency]) => currency);
	return holdings.length === 1 ? holdings[0] : '';
}

export interface BuyFormValidationInput {
	date: string;
	securityAccount: string;
	cashAccount: string;
	/** The effective commodity (derived or hand-picked). */
	commodity: string;
	quantity: number | undefined;
	price: number | undefined;
	priceCurrency: string;
	fee: number | undefined;
	feeAccount: string;
}

/**
 * What is still missing or invalid before the Buy draft can be confirmed.
 * Quantity and price must be greater than zero, the fee (when entered) zero
 * or greater, and a fee above zero needs its account.
 */
export function buyFormMissingFields(input: BuyFormValidationInput): string[] {
	const missing: string[] = [];
	if (!input.date) missing.push('date');
	if (!input.securityAccount) missing.push('security account');
	if (!input.cashAccount) missing.push('cash account');
	if (!input.commodity) missing.push('commodity');
	if (!((input.quantity ?? 0) > 0)) missing.push('quantity > 0');
	if (!((input.price ?? 0) > 0)) missing.push('price > 0');
	if (!input.priceCurrency) missing.push('price currency');
	if (input.fee != null && input.fee < 0) missing.push('fee ≥ 0');
	if (input.fee != null && input.fee > 0 && !input.feeAccount) missing.push('fee account');
	return missing;
}
