<script lang="ts">
	/**
	 * N26 config form: the statement-level fields plus the shared distribution
	 * accounts. The cash leg is the shared `cashAccount` field (the N26 bank
	 * account) — there is no separate account field. Rules are edited on the
	 * rules page.
	 */
	import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
	import DistributionConfigForm from './DistributionConfigForm.svelte';
	import type { DistributionConfig } from './distribution';
	import { n26BuiltInDefaults, type N26Config } from './n26';

	interface Props {
		value: N26Config;
		onchange: (config: N26Config) => void;
	}
	let { value, onchange }: Props = $props();

	/** The optional text fields; cleared ones are dropped so the importer's defaults apply. */
	const FIELDS: ['currency' | 'defaultIncome' | 'defaultExpense', string, string, string][] = [
		['currency', 'Account currency', 'default EUR', 'EUR'],
		['defaultIncome', 'Default income account', 'uncategorized incoming', PLACEHOLDER_ACCOUNT],
		['defaultExpense', 'Default expense account', 'uncategorized outgoing', PLACEHOLDER_ACCOUNT]
	];

	/** Merges a shared-form patch into the config. */
	function changed(patch: Partial<DistributionConfig>) {
		onchange({ ...value, ...patch });
	}
</script>

<div class="flex flex-col gap-3">
	{#each FIELDS as [key, label, hint, placeholder] (key)}
		<label class="form-control w-full">
			<span class="text-sm">{label} <span class="text-xs opacity-50">{hint}</span></span>
			<input
				class="input input-bordered input-sm w-full font-mono"
				type="text"
				spellcheck="false"
				value={value[key] ?? ''}
				{placeholder}
				oninput={(e) => onchange({ ...value, [key]: e.currentTarget.value.trim() || undefined })}
			/>
		</label>
	{/each}

	<DistributionConfigForm
		{value}
		builtInDefaults={n26BuiltInDefaults}
		importerId="n26"
		onchange={changed}
	/>
</div>
