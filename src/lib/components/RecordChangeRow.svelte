<script lang="ts">
	/**
	 * One record change (add/update/delete) with a checkbox, for picking records in the source
	 * browser (`SourceBrowser.svelte`). The same rendering as `ChannelRecords.svelte`'s preview,
	 * which this does not touch, so each can change independently.
	 */
	import { describeRecord, fieldDiffs } from '#lib/services/crdtRecordDiff';
	import type { CrdtRecord } from '#lib/services/folder/crdtSync';
	import type { RecordChange } from '#lib/storage/crdtDocStore';

	let {
		change,
		checked,
		onToggle
	}: {
		change: RecordChange<unknown>;
		checked: boolean;
		onToggle: (checked: boolean) => void;
	} = $props();

	const actionClass = { add: 'badge-success', update: 'badge-warning', delete: 'badge-error' };
	const record = (c: RecordChange<unknown>) => (c.after ?? c.before) as CrdtRecord | undefined;
	const label = $derived(describeRecord(record(change)) || change.id);
	const diffs = $derived(
		fieldDiffs(change.before as CrdtRecord | undefined, change.after as CrdtRecord | undefined)
	);
</script>

<li class="bg-base-300 rounded-box p-2 text-sm">
	<label class="flex items-start gap-2">
		<input
			type="checkbox"
			class="checkbox checkbox-sm mt-0.5"
			{checked}
			onchange={(e) => onToggle(e.currentTarget.checked)}
		/>
		<span class="min-w-0 flex-1">
			<span class="flex items-center gap-2">
				<span class="badge badge-sm badge-soft {actionClass[change.action]}">{change.action}</span>
				<span class="min-w-0 flex-1 truncate">{label}</span>
			</span>
			<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-2 font-mono text-xs">
				{#each diffs as f (f.field)}
					<dt class="text-base-content/60">{f.field}</dt>
					<dd class="break-all">
						{#if f.before !== undefined}<span class="text-error line-through">{f.before}</span>{/if}
						{#if f.before !== undefined && f.after !== undefined}
							→
						{/if}
						{#if f.after !== undefined}<span class="text-success">{f.after}</span>{/if}
					</dd>
				{/each}
			</dl>
		</span>
	</label>
</li>
