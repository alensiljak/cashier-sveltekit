<script lang="ts">
	/**
	 * N26 config form: the statement-level fields plus the shared distribution
	 * accounts. Rules are edited on the rules page.
	 */
	import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
	import DistributionConfigForm from './DistributionConfigForm.svelte';
	import type { DistributionConfig } from './distribution';
	import { migrateN26Config, n26BuiltInDefaults, type N26Config } from './n26';

	interface Props {
		value: N26Config;
		onchange: (config: N26Config) => void;
	}
	let { value, onchange }: Props = $props();

	/**
	 * Legacy fields (`isinToSymbol`, `dividendAccount`, `dividendPayee`) are migrated
	 * on receipt, like the import does on extract: the form shows what the import
	 * actually books (a legacy value equal to the built-in default no longer masks
	 * the common defaults; a custom one moves to the new field and can be cleared),
	 * and the next change persists the migrated shape.
	 */
	let migrated = $derived(migrateN26Config(value));

	/** The optional text fields; cleared ones are dropped so the importer's defaults apply. */
	const FIELDS: ['currency' | 'defaultIncome' | 'defaultExpense', string, string, string][] = [
		['currency', 'Account currency', 'default EUR', 'EUR'],
		['defaultIncome', 'Default income account', 'uncategorized incoming', PLACEHOLDER_ACCOUNT],
		['defaultExpense', 'Default expense account', 'uncategorized outgoing', PLACEHOLDER_ACCOUNT]
	];

	/**
	 * What the importer actually resolves with: the bank account is always the cash
	 * leg (a cashAccount override is not saved — it would break duplicate
	 * detection). The other roles read from the migrated config passed down as
	 * `value`; the deprecated `dividendAccount` no longer applies separately —
	 * the migration moved it into `distributionAccount`.
	 */
	let displayOverrides = $derived({ cash: migrated.account });

	/** Drops the cash-account patch: N26 books every cash leg on the bank account. */
	function changed(patch: Partial<DistributionConfig>) {
		const { cashAccount: _notForN26, ...rest } = patch;
		onchange({ ...migrated, ...rest });
	}
</script>

<div class="flex flex-col gap-3">
	<label class="form-control w-full">
		<span class="text-sm">N26 account <span class="text-xs opacity-50">required</span></span>
		<input
			class="input input-bordered input-sm w-full font-mono"
			type="text"
			spellcheck="false"
			required
			value={migrated.account ?? ''}
			placeholder="Assets:Bank-Accounts:N26"
			oninput={(e) => onchange({ ...migrated, account: e.currentTarget.value })}
		/>
	</label>

	{#each FIELDS as [key, label, hint, placeholder] (key)}
		<label class="form-control w-full">
			<span class="text-sm">{label} <span class="text-xs opacity-50">{hint}</span></span>
			<input
				class="input input-bordered input-sm w-full font-mono"
				type="text"
				spellcheck="false"
				value={migrated[key] ?? ''}
				{placeholder}
				oninput={(e) => onchange({ ...migrated, [key]: e.currentTarget.value.trim() || undefined })}
			/>
		</label>
	{/each}

	<DistributionConfigForm
		value={migrated}
		{displayOverrides}
		builtInDefaults={n26BuiltInDefaults}
		importerId="n26"
		onchange={changed}
	/>
</div>
