<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import Fab from '#lib/components/FAB.svelte';
	import DateField from '#lib/components/DateField.svelte';
	import AmountKeypad from '#lib/components/AmountKeypad.svelte';
	import SearchableSelect from '#lib/components/SearchableSelect.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { xact as xactStore, xactId } from '#lib/data/mainStore';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import appService from '#lib/services/appService';
	import { SettingKeys, settings } from '#lib/settings';
	import { buildBuyTrade, type AnnotationStyle } from '#lib/tradeEntry/buildBuyTrade';
	import {
		accountsWithPrefix,
		buyFormMissingFields,
		deriveCommodityFromHoldings,
		securityAccountChoices
	} from '#lib/tradeEntry/buyFormLogic';
	import { Dec } from '#lib/utils/decimal';

	const ledgerLoaded = fullLedgerService.loaded;
	const ledgerVersion = fullLedgerService.version;

	let dataLoaded = $state(false);
	let date = $state(new Date().toISOString().substring(0, 10));

	// Account/commodity choices.
	let rootAccount = $state<string | null>(null);
	let securityAccounts = $state<string[]>([]);
	let cashAccounts = $state<string[]>([]);
	let feeAccounts = $state<string[]>([]);
	let commodities = $state<string[]>([]);
	let operatingCurrencies = $state<string[]>([]);

	// Form state.
	let securityAccount = $state('');
	let cashAccount = $state('');
	let feeAccount = $state('');
	let commodity = $state('');
	/** Commodity derived from the security account's single holding, when unambiguous. */
	let derivedCommodity = $state('');
	/** True while the holdings lookup for the chosen account is in flight. */
	let commodityPending = $state(false);
	let quantity = $state<number | undefined>(undefined);
	let price = $state<number | undefined>(undefined);
	let priceCurrency = $state('');
	let annotationStyle = $state<AnnotationStyle>('{');
	let fee = $state<number | undefined>(undefined);

	let keypadField = $state<'quantity' | 'price' | 'fee' | null>(null);

	// Plain (non-reactive) bookkeeping for the effects below.
	let loadedVersion = -1;
	let prevSecurityAccount: string | undefined;
	let commodityRequestId = 0;

	onMount(async () => {
		try {
			await fullLedgerService.ensureLoaded();
		} catch (e) {
			console.warn(`Could not load the ledger: ${e instanceof Error ? e.message : e}`);
		} finally {
			dataLoaded = true;
		}
	});

	/** Fetches the picker lists. Safe to re-run: user input lives in separate
	 *  state, and the price currency is only defaulted while empty. */
	async function loadLists() {
		const version = get(ledgerVersion);
		try {
			const [accounts, commodityDirectives, opCurrencies, root, defaultCurrency] =
				await Promise.all([
					fullLedgerService.getAllAccounts(),
					fullLedgerService.getCommodityDirectives(),
					fullLedgerService.getOperatingCurrencies(),
					settings.get<string>(SettingKeys.rootInvestmentAccount),
					appService.getDefaultCurrency()
				]);

			rootAccount = root ?? null;
			const names = accounts.map((a) => a.name);
			// All accounts under the root investment account, including zero-position
			// ones (unlike loadInvestmentAccounts, which filters by non-zero value).
			securityAccounts = securityAccountChoices(names, root);
			cashAccounts = accountsWithPrefix(names, 'Assets:');
			feeAccounts = accountsWithPrefix(names, 'Expenses:');
			commodities = commodityDirectives.map((c) => c.currency);
			operatingCurrencies = opCurrencies;
			if (!priceCurrency) priceCurrency = opCurrencies[0] ?? defaultCurrency;
		} catch (e) {
			console.warn(`Could not load Buy form data: ${e instanceof Error ? e.message : e}`);
		} finally {
			dataLoaded = true;
			loadedVersion = version;
		}
	}

	// Reload the pickers when the ledger is re-parsed (e.g. a save invalidated
	// it while this form was open) — ensureLoaded() alone returns immediately
	// during a reload and would leave the lists empty. Also covers the initial
	// load once ensureLoaded() finishes.
	$effect(() => {
		const version = $ledgerVersion;
		if ($ledgerLoaded && dataLoaded && version !== loadedVersion) {
			void loadLists();
		}
	});

	/**
	 * Derives the commodity from the chosen account's holdings when it holds
	 * exactly one non-operating-currency commodity; otherwise the explicit
	 * picker stays visible (first purchase, or several holdings). Driven by an
	 * effect rather than the picker's onchange so keyboard (arrow-key)
	 * selection in SearchableSelect is covered too. A request id guards
	 * against stale responses when the account changes mid-flight.
	 */
	$effect(() => {
		const account = securityAccount;
		const currencies = operatingCurrencies;
		if (!dataLoaded) return;
		if (account !== prevSecurityAccount) {
			prevSecurityAccount = account;
			// A new account invalidates both the derived commodity and any
			// hand-picked one.
			derivedCommodity = '';
			commodity = '';
		}
		if (!account) {
			commodityPending = false;
			return;
		}
		const requestId = ++commodityRequestId;
		commodityPending = true;
		void deriveCommodity(account, currencies, requestId);
	});

	async function deriveCommodity(account: string, currencies: string[], requestId: number) {
		try {
			const held = await fullLedgerService.getAccountWithBalances(account);
			if (requestId !== commodityRequestId) return; // a newer account was picked meanwhile
			derivedCommodity = deriveCommodityFromHoldings(held?.balances, currencies);
		} catch (e) {
			if (requestId === commodityRequestId) {
				console.warn(
					`Could not load holdings for "${account}": ${e instanceof Error ? e.message : e}`
				);
			}
		} finally {
			if (requestId === commodityRequestId) commodityPending = false;
		}
	}

	let effectiveCommodity = $derived(derivedCommodity || commodity);

	let missingFields = $derived(
		buyFormMissingFields({
			date,
			securityAccount,
			cashAccount,
			commodity: effectiveCommodity,
			quantity,
			price,
			priceCurrency,
			fee,
			feeAccount
		})
	);

	let canConfirm = $derived(
		$ledgerLoaded && dataLoaded && !commodityPending && missingFields.length === 0
	);

	/** Read-only total preview (qty × price + fee) in the annotation currency. */
	let totalPreview = $derived.by(() => {
		if (!((quantity ?? 0) > 0) || !((price ?? 0) > 0) || !priceCurrency) return '';
		const total = Dec.parse(String(quantity))
			.mul(Dec.parse(String(price)))
			.add(fee != null && fee > 0 ? Dec.parse(String(fee)) : Dec.ZERO);
		return `${total.toString()} ${priceCurrency}`;
	});

	function onKeypadConfirm(value: number | null) {
		if (keypadField === 'quantity') quantity = value ?? undefined;
		else if (keypadField === 'price') price = value ?? undefined;
		else if (keypadField === 'fee') fee = value ?? undefined;
		keypadField = null;
	}

	async function onConfirm() {
		if (!canConfirm) return;
		const draft = buildBuyTrade({
			date,
			securityAccount,
			commodity: effectiveCommodity,
			cashAccount,
			quantity: quantity!,
			price: price!,
			priceCurrency,
			annotationStyle,
			fee,
			feeAccount
		});
		xactStore.set(draft);
		xactId.set(undefined);
		// Replace the form in history so Back after save does not return to it.
		await goto('/tx', { replace: true });
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Buy">
		{#snippet actions()}
			<HelpButton topic="tx-buy" />
		{/snippet}
	</Toolbar>

	<section
		class="container mx-auto flex-1 touch-pan-y space-y-4 overflow-y-auto px-4 py-4 lg:max-w-screen-sm"
	>
		{#if !$ledgerLoaded}
			<div class="alert alert-warning text-sm">
				<span>The ledger is not loaded — account and commodity lists are unavailable.</span>
			</div>
		{:else if !dataLoaded}
			<div class="flex justify-center py-8">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{/if}

		{#if dataLoaded && $ledgerLoaded && !rootAccount}
			<div class="alert alert-warning text-sm">
				<span>
					No root investment account is set — set it in
					<a class="link" href="/settings">Settings</a>
					to choose a security account.
				</span>
			</div>
		{/if}

		<DateField bind:value={date} />

		<!-- Security (shares) account -->
		<div class="form-control">
			<div class="label">
				<span class="label-text font-semibold">Security account</span>
			</div>
			<SearchableSelect
				options={securityAccounts}
				bind:value={securityAccount}
				placeholder="Select security account…"
			/>
		</div>

		<!-- Commodity: derived from holdings, else explicit picker -->
		<div class="form-control">
			<div class="label">
				<span class="label-text font-semibold">Commodity</span>
				{#if commodityPending}
					<span class="loading loading-spinner loading-xs"></span>
				{/if}
			</div>
			{#if derivedCommodity}
				<input
					id="commodity"
					type="text"
					class="input rounded"
					readonly
					value={derivedCommodity}
					title="Derived from the account's holdings"
				/>
			{:else}
				<SearchableSelect
					options={commodities}
					bind:value={commodity}
					placeholder="Select commodity…"
				/>
			{/if}
		</div>

		<!-- Cash account -->
		<div class="form-control">
			<div class="label">
				<span class="label-text font-semibold">Cash account</span>
			</div>
			<SearchableSelect
				options={cashAccounts}
				bind:value={cashAccount}
				placeholder="Select cash account…"
			/>
		</div>

		<!-- Quantity -->
		<div class="form-control">
			<label class="label" for="quantity">
				<span class="label-text font-semibold">Quantity</span>
			</label>
			<input
				id="quantity"
				type="text"
				readonly
				placeholder="Quantity"
				class="input cursor-pointer rounded text-right"
				value={quantity ?? ''}
				onclick={() => (keypadField = 'quantity')}
			/>
		</div>

		<!-- Price + currency -->
		<div class="form-control">
			<label class="label" for="price">
				<span class="label-text font-semibold">Price per share</span>
			</label>
			<div class="flex gap-2">
				<input
					id="price"
					type="text"
					readonly
					placeholder="Price"
					class="input flex-1 cursor-pointer rounded text-right"
					value={price ?? ''}
					onclick={() => (keypadField = 'price')}
				/>
				<input
					type="text"
					placeholder="CCY"
					class="input w-24 rounded text-center uppercase"
					bind:value={priceCurrency}
					oninput={() => (priceCurrency = priceCurrency?.toUpperCase())}
				/>
			</div>
		</div>

		<!-- Annotation style -->
		<div class="form-control">
			<div class="label">
				<span class="label-text font-semibold">Annotation</span>
			</div>
			<div class="join">
				<button
					type="button"
					class={[
						'join-item btn btn-sm',
						{ 'btn-primary': annotationStyle === '{', 'btn-outline': annotationStyle !== '{' }
					]}
					onclick={() => (annotationStyle = '{')}
					title="Cost basis (typical for stocks)"
				>
					{'{'}cost{'}'}
				</button>
				<button
					type="button"
					class={[
						'join-item btn btn-sm',
						{ 'btn-primary': annotationStyle === '@', 'btn-outline': annotationStyle !== '@' }
					]}
					onclick={() => (annotationStyle = '@')}
					title="Price, no cost basis (typical for currency conversions)"
				>
					@ price
				</button>
			</div>
		</div>

		<!-- Optional fee -->
		<div class="form-control">
			<label class="label" for="fee">
				<span class="label-text font-semibold">
					Fee <span class="font-normal opacity-60">(optional)</span>
				</span>
			</label>
			<div class="flex gap-2">
				<input
					id="fee"
					type="text"
					readonly
					placeholder="Fee"
					class="input flex-1 cursor-pointer rounded text-right"
					value={fee ?? ''}
					onclick={() => (keypadField = 'fee')}
				/>
			</div>
			{#if fee != null && fee > 0}
				<div class="mt-2">
					<SearchableSelect
						options={feeAccounts}
						bind:value={feeAccount}
						placeholder="Select fee account…"
					/>
				</div>
			{/if}
		</div>

		<!-- Total preview -->
		{#if totalPreview}
			<div class="bg-base-200 rounded px-3 py-2 text-sm">
				Total: <span class="font-mono">{totalPreview}</span>
				<span class="opacity-60">— the cash leg auto-balances to this amount</span>
			</div>
		{/if}

		{#if dataLoaded && missingFields.length > 0}
			<p class="text-warning text-sm">Enter: {missingFields.join(', ')}</p>
		{/if}
	</section>

	<Fab
		Icon={CheckIcon}
		ariaLabel="Create Buy transaction"
		onclick={onConfirm}
		disabled={!canConfirm}
	/>
</main>

{#if keypadField}
	<AmountKeypad
		initialValue={keypadField === 'quantity' ? quantity : keypadField === 'price' ? price : fee}
		onConfirm={onKeypadConfirm}
		onCancel={() => (keypadField = null)}
	/>
{/if}
