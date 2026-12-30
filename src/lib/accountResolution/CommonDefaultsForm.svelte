<script lang="ts">
	/**
	 * The investment account defaults: one template per account role, shared by every
	 * provider. Each row shows the account it resolves to for a sample broker, with
	 * its provenance and a red flag when that account is not open in the book.
	 * Only what the user types or picks is saved.
	 */
	import { onMount } from 'svelte';
	import {
		extractBrokerNames,
		resolveAccount,
		type AccountRole,
		type ResolutionSource
	} from './resolution';
	import { loadCommonDefaults, saveCommonDefaults, type CommonDefaults } from './defaults';
	import {
		loadOpenAccountNames,
		loadOpenPositions,
		loadSymbolIsins
	} from '#lib/importers/existing';
	import appService from '#lib/services/appService';
	import Notifier from '#lib/utils/notifier';

	/** Role rows: role, label, example template. */
	const ROWS: [AccountRole, string, string][] = [
		['cash', 'Cash account', 'Assets:Investment:{broker}:Cash:{currency}'],
		['security', 'Security account', 'Assets:Investment:{broker}:Shares:{symbol}'],
		['fees', 'Fees account', 'Expenses:Fees:{broker}'],
		['distribution', 'Distribution (dividend) account', 'Income:Dividends:{broker}:{symbol}'],
		['interest', 'Distribution (interest) account', 'Income:Interest:{broker}:{symbol}'],
		['withholdingTax', 'Withholding tax account', 'Expenses:Taxes:{broker}'],
		['capitalGains', 'Capital gains account', 'Income:Capital-Gains:{broker}:{symbol}'],
		['brokerInterest', 'Broker interest account', 'Income:Interest:{broker}'],
		['transfer', 'Transfer account', 'Assets:Bank:{currency}']
	];

	const SOURCES: Partial<Record<ResolutionSource, string>> = {
		'provider-override': 'explicit',
		'common-default': 'common default',
		heuristic: 'guessed (heuristic)'
	};

	let defaults = $state<CommonDefaults>({});
	let accountNames = $state<string[] | undefined>(undefined);
	let brokers = $state<string[]>([]);
	let broker = $state('');
	let sampleCurrency = $state('EUR');
	let sampleSymbol = $state<string | undefined>(undefined);
	let positions = $state<Map<string, string[]>>(new Map());
	/** The saved defaults are loaded; editing before that would overwrite them. */
	let loaded = $state(false);

	onMount(async () => {
		try {
			defaults = await loadCommonDefaults();
			loaded = true;
		} catch (e) {
			Notifier.error(`Could not load the account defaults: ${e}`);
		}
		try {
			const names = [...(await loadOpenAccountNames())];
			accountNames = names;
			brokers = extractBrokerNames(names);
			broker ||= brokers[0] ?? '';
		} catch {
			// Ledger unavailable: no suggestions and no existence check.
		}
		try {
			sampleCurrency = await appService.getDefaultCurrency();
		} catch {
			// Keep the EUR sample.
		}
		try {
			sampleSymbol = (await loadSymbolIsins())[0]?.[0];
		} catch {
			// No sample symbol: {symbol} templates stay unfilled.
		}
		try {
			positions = await loadOpenPositions();
		} catch {
			// No positions: {symbol} templates are not flagged.
		}
	});

	let brokerRoot = $derived(broker.trim() ? `Assets:Investment:${broker.trim()}` : undefined);

	/** The symbols held under the sample broker's root. */
	let heldSymbols = $derived(
		[...positions]
			.filter(([, accounts]) => accounts.some((a) => a.startsWith(`${brokerRoot}:`)))
			.map(([symbol]) => symbol)
	);

	function resolve(role: AccountRole, symbol: string | undefined) {
		return resolveAccount({
			brokerName: broker.trim(),
			role,
			currency: sampleCurrency,
			symbol,
			commonDefaults: defaults,
			book: { accountNames, brokerRoot }
		});
	}

	/**
	 * A `{symbol}` template is flagged only when no held symbol yields an open
	 * account, and not at all when nothing is known to be held.
	 */
	function check(role: AccountRole) {
		if (!defaults[role]?.includes('{symbol}')) return resolve(role, sampleSymbol);
		const held = heldSymbols.map((symbol) => resolve(role, symbol));
		const found = held.find((r) => r?.exists) ?? held[0];
		if (found) return found;
		const sample = resolve(role, sampleSymbol);
		return sample && { ...sample, exists: undefined };
	}

	/** The rows with their resolutions, recomputed when the inputs change. */
	let rows = $derived(
		ROWS.map(([role, label, example]) => ({ role, label, example, r: check(role) }))
	);

	async function save(role: AccountRole, text: string) {
		const next = { ...$state.snapshot(defaults) };
		if (text.trim()) next[role] = text.trim();
		else delete next[role];
		defaults = next;
		try {
			await saveCommonDefaults(next);
		} catch (e) {
			Notifier.error(`Could not save the account defaults: ${e}`);
		}
	}
</script>

<div class="flex flex-col gap-2">
	<p class="text-xs opacity-60">
		Investment account templates used when an importer has no account of its own; the security,
		fees, capital gains, broker interest and transfer roles await the trade-entry screens.
		{'{broker}'}, {'{currency}'} and {'{symbol}'} are filled in.
	</p>
	<label class="form-control w-full">
		<span class="text-sm">
			Sample broker <span class="text-xs opacity-50">for the check only, not saved</span>
		</span>
		<input
			class="input input-bordered input-sm w-full"
			type="text"
			list="common-defaults-brokers"
			bind:value={broker}
		/>
		<datalist id="common-defaults-brokers">
			{#each brokers as b (b)}<option value={b}></option>{/each}
		</datalist>
	</label>
	{#each rows as { role, label, example, r } (role)}
		<label class="form-control w-full">
			<span class="text-sm">{label}</span>
			<input
				class={[
					'input input-bordered input-sm w-full font-mono',
					r?.exists === false && 'input-error'
				]}
				type="text"
				spellcheck="false"
				list="common-defaults-accounts"
				value={defaults[role] ?? ''}
				placeholder={example}
				disabled={!loaded}
				onchange={(e) => save(role, e.currentTarget.value)}
			/>
			{#if r}
				<span class={['text-xs', r.exists === false ? 'text-error' : 'opacity-50']}>
					{r.account} — {SOURCES[r.source] ?? 'guessed'}
					{#if r.exists === false}
						— not open in the book; pick an existing account to replace it
					{/if}
				</span>
			{/if}
		</label>
	{/each}
	<datalist id="common-defaults-accounts">
		{#each accountNames ?? [] as name (name)}<option value={name}></option>{/each}
	</datalist>
</div>
