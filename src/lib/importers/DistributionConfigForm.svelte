<script lang="ts" module>
	let counter = 0;
</script>

<script lang="ts">
	/**
	 * The shared provider-override config form for distribution accounts. The broker
	 * is picked by name (offered from the book's account names, free text allowed);
	 * each account role shows the resolved value as the input's placeholder, with its
	 * provenance (explicit vs guessed) and a red flag when the resolved account is not
	 * open in the book. Only what the user types is saved — guessed values, including
	 * the provider's built-in defaults, are never persisted (see the
	 * account-resolution spec).
	 */
	import { onMount } from 'svelte';
	import { brokerAccountRoot, layeredCashTemplate, type DistributionConfig } from './distribution';
	import {
		extractBrokerNames,
		fillRoleTemplate,
		resolveAccount,
		suggestBrokerName,
		type AccountResolution,
		type AccountRole,
		type ResolutionSource
	} from '#lib/accountResolution/resolution';
	import { loadCommonDefaults, type CommonDefaults } from '#lib/accountResolution/defaults';
	import { loadOpenAccountNames, loadOpenPositions, loadSymbolIsins } from './existing';
	import appService from '#lib/services/appService';

	/** The text fields of the shared config base this form edits. */
	type TextField =
		| 'brokerName'
		| 'cashAccount'
		| 'distributionAccount'
		| 'interestAccount'
		| 'withholdingTaxAccount'
		| 'distributionPayee';

	interface Props {
		value: DistributionConfig;
		/** Patches are merged into the provider config by the parent. */
		onchange: (patch: Partial<DistributionConfig>) => void;
		/**
		 * Extra overrides for the resolution display, merged over the config's own
		 * values (e.g. N26's bank account as the cash leg). Defaults to none.
		 */
		displayOverrides?: Partial<Record<AccountRole, string>>;
		/**
		 * The provider's built-in default templates: the resolution layer below the
		 * common defaults. Shown as guessed, never saved.
		 */
		builtInDefaults?: Partial<Record<AccountRole, string>>;
		/** Importer id, for suggesting a broker name. */
		importerId?: string;
	}
	let { value, onchange, displayOverrides, builtInDefaults, importerId }: Props = $props();

	/** Role rows: role, config field, label. */
	const ROWS: [AccountRole, TextField, string][] = [
		['cash', 'cashAccount', 'Cash account'],
		['distribution', 'distributionAccount', 'Distribution (dividend) account'],
		['interest', 'interestAccount', 'Distribution (interest) account'],
		['withholdingTax', 'withholdingTaxAccount', 'Withholding tax account']
	];

	/** How each resolution layer reads in the provenance line. */
	const SOURCES: Record<ResolutionSource, string> = {
		'provider-override': 'explicit',
		'common-default': 'guessed (common default)',
		'built-in-default': 'guessed (built-in default)',
		heuristic: 'guessed (heuristic)'
	};

	let listId = `broker-names-${++counter}`;
	let accountNames = $state<string[] | undefined>(undefined);
	let commonDefaults = $state<CommonDefaults>({});
	let brokers = $state<string[]>([]);
	let sampleCurrency = $state('EUR');
	let sampleSymbol = $state<string | undefined>(undefined);
	let positions = $state<Map<string, string[]> | undefined>(undefined);
	let loaded = $state(false);

	onMount(async () => {
		try {
			const names = [...(await loadOpenAccountNames())];
			accountNames = names;
			brokers = extractBrokerNames(names);
		} catch {
			// Ledger unavailable: no suggestions and no existence check.
		}
		try {
			commonDefaults = await loadCommonDefaults();
		} catch {
			// Settings unavailable: resolution shows provider overrides only.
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
		loaded = true;
	});

	/** The broker name suggested for this importer, when a book candidate matches. */
	let suggestedBroker = $derived(importerId ? suggestBrokerName(importerId, brokers) : undefined);

	/** The config's own templates plus the display overrides (which win on conflict). */
	function overrides(): Partial<Record<AccountRole, string>> {
		const merged: Partial<Record<AccountRole, string>> = {
			cash: value.cashAccount,
			distribution: value.distributionAccount,
			interest: value.interestAccount,
			withholdingTax: value.withholdingTaxAccount
		};
		for (const [role, template] of Object.entries(displayOverrides ?? {})) {
			if (template !== undefined) merged[role as AccountRole] = template;
		}
		return merged;
	}

	/**
	 * The broker root: from the broker name first, then the last leg of the cash
	 * template selected through the same layers the import uses (overrides,
	 * common defaults, built-in defaults) — so the form and the import derive
	 * the root consistently.
	 */
	let brokerRoot = $derived(
		brokerAccountRoot(
			value.brokerName,
			layeredCashTemplate(
				{ brokerName: value.brokerName, cashAccount: overrides().cash },
				{ commonDefaults, builtInDefaults }
			)
		)
	);

	/** The symbols held under the broker root (for {symbol} existence sampling). */
	let heldSymbols = $derived(
		[...(positions ?? [])]
			.filter(([, accounts]) =>
				brokerRoot
					? accounts.some((a) => a === brokerRoot || a.startsWith(`${brokerRoot}:`))
					: false
			)
			.map(([symbol]) => symbol)
	);

	/** The resolved account for a role with a given sample symbol. */
	function resolve(role: AccountRole, symbol: string | undefined): AccountResolution | undefined {
		if (!loaded) return undefined;
		return resolveAccount({
			brokerName: value.brokerName ?? '',
			role,
			currency: sampleCurrency,
			symbol,
			providerOverrides: overrides(),
			commonDefaults,
			builtInDefaults,
			book: { accountNames, brokerRoot }
		});
	}

	/**
	 * The template the resolution would use for a role, walking the template layers
	 * like resolveAccount does (an unfillable template falls through).
	 */
	function templateFor(role: AccountRole): string | undefined {
		const values = {
			broker: value.brokerName ?? '',
			currency: sampleCurrency,
			symbol: sampleSymbol
		};
		for (const template of [overrides()[role], commonDefaults[role], builtInDefaults?.[role]]) {
			if (template && fillRoleTemplate(template, values)) return template;
		}
		return undefined;
	}

	/**
	 * The resolution to display for a role. A `{symbol}` template is checked against
	 * each symbol held under the broker root and flagged only when none produces an
	 * open account; with no position information it is not flagged at all. Other
	 * templates are checked with the book's default currency and one sample symbol.
	 */
	function check(role: AccountRole): AccountResolution | undefined {
		const template = templateFor(role);
		if (!template?.includes('{symbol}')) return resolve(role, sampleSymbol);
		if (heldSymbols.length === 0) {
			const sample = resolve(role, sampleSymbol);
			return sample && { ...sample, exists: undefined };
		}
		const held = heldSymbols.map((symbol) => resolve(role, symbol));
		return held.find((r) => r?.exists) ?? held[0];
	}

	function setField(field: TextField, text: string) {
		onchange({ [field]: text.trim() || undefined });
	}

	/** The rows with their resolutions, recomputed when the inputs change. */
	let rows = $derived(
		ROWS.map(([role, field, label]) => ({
			role,
			field,
			label,
			r: loaded ? check(role) : undefined,
			// A saved explicit value equal to the built-in default (e.g. a config
			// seeded before the seeding stopped): shown so the user can see it is
			// the shipped template, not a custom choice.
			matchesBuiltIn: value[field] !== undefined && value[field] === builtInDefaults?.[role]
		}))
	);

	/**
	 * Whether any template in play contains {broker} while no broker name is set.
	 * Such layers are skipped silently at resolution time, so the Broker field
	 * needs a visible hint exactly in that situation.
	 */
	let brokerHint = $derived(
		!value.brokerName &&
			[overrides(), commonDefaults, builtInDefaults ?? {}].some((layer) =>
				Object.values(layer).some((t) => typeof t === 'string' && t.includes('{broker}'))
			)
	);
</script>

<div class="flex flex-col gap-2">
	<span class="text-sm">
		Accounts
		<span class="text-xs opacity-50">
			leave a field empty to use the guessed value shown as placeholder; only what you type is
			saved. {'{broker}'}, {'{currency}'} and {'{symbol}'} are filled in
		</span>
	</span>
	<label class="form-control w-full">
		<span class="text-sm">Broker</span>
		<input
			class="input input-bordered input-sm w-full {brokerHint ? 'input-warning' : ''}"
			type="text"
			list={listId}
			value={value.brokerName ?? ''}
			placeholder={suggestedBroker ? `e.g. ${suggestedBroker}` : 'Broker name'}
			oninput={(e) => onchange({ brokerName: e.currentTarget.value.trim() || undefined })}
		/>
		<datalist id={listId}>
			{#each brokers as b (b)}<option value={b}></option>{/each}
		</datalist>
		{#if brokerHint}
			<span class="text-warning text-xs">
				Important: needed to fill {'{broker}'} in the templates below — without a broker name, those
				layers are skipped.
			</span>
		{/if}
	</label>
	{#if suggestedBroker && value.brokerName !== suggestedBroker}
		<button
			type="button"
			class="btn btn-xs btn-outline w-fit"
			onclick={() => onchange({ brokerName: suggestedBroker })}
		>
			Use suggested: {suggestedBroker}
		</button>
	{/if}
	{#each rows as { role, field, label, r, matchesBuiltIn } (role)}
		<label class="form-control w-full">
			<span class="text-sm">{label}</span>
			<input
				class="input input-bordered input-sm w-full font-mono {r?.exists === false
					? 'input-error'
					: ''}"
				type="text"
				list="{listId}-accounts"
				value={value[field] ?? ''}
				placeholder={r?.account ?? ''}
				oninput={(e) => setField(field, e.currentTarget.value)}
			/>
			{#if r}
				<span class="text-xs {r.exists === false ? 'text-error' : 'opacity-50'}">
					{SOURCES[r.source]}
					{#if r.exists === false}
						— not open in the book; pick an existing account and save it explicitly
					{/if}
				</span>
			{/if}
			{#if matchesBuiltIn}
				<span class="text-xs opacity-50">same as the built-in default</span>
			{/if}
		</label>
	{/each}
	<!-- Existing accounts to pick from, e.g. to replace a flagged one. -->
	<datalist id="{listId}-accounts">
		{#each accountNames ?? [] as name (name)}<option value={name}></option>{/each}
	</datalist>
	<label class="form-control w-full">
		<span class="text-sm">Distribution payee</span>
		<input
			class="input input-bordered input-sm w-full font-mono"
			type="text"
			value={value.distributionPayee ?? ''}
			placeholder={'{symbol} distribution'}
			oninput={(e) => setField('distributionPayee', e.currentTarget.value)}
		/>
	</label>
</div>
