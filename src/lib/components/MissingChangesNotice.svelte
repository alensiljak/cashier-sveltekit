<script lang="ts">
	/** Changes that sync found missing in a channel's storage (see services/missingChanges.ts). */
	import {
		dismissMissingChanges,
		loadMissingChanges,
		type MissingChanges
	} from '#lib/services/missingChanges';
	import type { DocKind } from '#lib/sync/ydocDevices';

	interface Props {
		/** The list is read again when this changes, e.g. while a sync runs and when it ends. */
		activity?: unknown;
	}

	let { activity }: Props = $props();

	const kindLabels: Record<DocKind, string> = {
		settings: 'shared settings',
		xacts: 'working set',
		scx: 'scheduled transactions'
	};
	const channelLabels = { webdav: 'WebDAV folder', s3: 'S3 bucket' };

	let entries = $state.raw<MissingChanges[]>([]);

	async function load() {
		try {
			entries = await loadMissingChanges();
		} catch (e) {
			console.warn('[missing-changes] Could not read what is missing:', e);
		}
	}

	$effect(() => {
		void activity;
		void load();
	});

	async function dismiss(entry: MissingChanges) {
		await dismissMissingChanges(entry);
		await load();
	}
</script>

{#each entries as entry (`${entry.remoteId}|${entry.deviceId}|${entry.waiting}`)}
	<div
		class="alert alert-warning flex-col items-stretch text-sm"
		role="status"
		data-testid="missing-changes"
	>
		<h2 class="font-semibold">
			Changes of {entry.name || `device ${entry.deviceId.slice(0, 6)}`} are missing
		</h2>
		<p>
			Some of its changes are not in the {channelLabels[entry.channel]}
			({entry.kinds.map((k) => kindLabels[k]).join(', ')}).
			{#if entry.waiting}
				Later changes cannot be applied without them.
			{:else}
				Everything else is merged.
			{/if}
			Run <strong>Sync now</strong> on that device, then here.
		</p>
		{#if !entry.waiting}
			<div class="flex justify-end">
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => dismiss(entry)}>
					Dismiss
				</button>
			</div>
		{/if}
	</div>
{/each}
