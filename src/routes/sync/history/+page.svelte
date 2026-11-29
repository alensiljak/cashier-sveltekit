<script lang="ts">
	import { onMount } from 'svelte';
	import SaveIcon from '@lucide/svelte/icons/save';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import HistorySettings from '#lib/components/HistorySettings.svelte';
	import db from '#lib/data/db';
	import {
		listSnapshots,
		onSnapshotSaved,
		saveSnapshotNow,
		setKeep,
		type Snapshot,
		type SnapshotReason
	} from '#lib/services/history/history';
	import { copyLocations } from '#lib/services/history/copies';
	import { peerOf } from '#lib/sync/identityMigration';
	import Notifier from '#lib/utils/notifier';

	const REASONS: Record<SnapshotReason, string> = {
		changes: 'Automatic: many changes',
		age: 'Automatic: changes after some days',
		manual: 'Saved by hand',
		'delete-all': 'Before Delete All',
		destroy: 'Before a destroy',
		reset: 'Before a reset',
		adopt: 'Before a reset from another device',
		restore: 'Before a restore'
	};

	let snapshots = $state<Snapshot[]>();
	let deviceNames = $state<Record<string, string>>({});
	let saving = $state(false);
	/** The channels each snapshot was uploaded to, by name. */
	let copies = $state.raw(new Map<string, ('s3' | 'webdav')[]>());

	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };

	function places({ name }: Snapshot): string {
		const uploaded = copies.get(name)?.map((channel) => CHANNELS[channel]);
		return uploaded ? `On this device · Uploaded to ${uploaded.join(' and ')}` : 'On this device';
	}

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	async function load() {
		try {
			const list = await listSnapshots();
			const peers = await db.peers.toArray();
			copies = await copyLocations();
			deviceNames = Object.fromEntries(
				list.map((s) => [s.device, peerOf(peers, s.device)?.name ?? s.device.slice(0, 8)])
			);
			snapshots = list;
		} catch (e) {
			snapshots = [];
			Notifier.error(`Could not read the history: ${message(e)}`);
		}
	}

	async function saveNow() {
		saving = true;
		try {
			if (await saveSnapshotNow()) Notifier.success('Snapshot saved');
			else Notifier.info('There is no data to save yet.');
			await load();
		} catch (e) {
			Notifier.error(`Could not save the snapshot: ${message(e)}`);
		} finally {
			saving = false;
		}
	}

	async function toggleKeep(snapshot: Snapshot, keep: boolean) {
		try {
			await setKeep(snapshot.name, keep);
		} catch (e) {
			Notifier.error(`Could not change Keep: ${message(e)}`);
		}
		await load();
	}

	const contents = ({ counts }: Snapshot) =>
		`Shared settings: ${counts.settings} · Working set: ${counts.workingSet} · Scheduled: ${counts.scx}`;

	onMount(() => {
		void load();
		return onSnapshotSaved(() => void load());
	});
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="History">
		{#snippet actions()}
			<HelpButton topic="history" />
		{/snippet}
	</Toolbar>
	<section class="flex-1 overflow-y-auto touch-pan-y p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			<button type="button" class="btn btn-primary w-full" disabled={saving} onclick={saveNow}>
				<SaveIcon size={16} />
				Save snapshot now
			</button>

			{#if snapshots?.length === 0}
				<p class="text-center text-sm opacity-70">There are no snapshots yet.</p>
			{:else if snapshots}
				<ul class="space-y-2">
					{#each snapshots as snapshot (snapshot.name)}
						<li class="rounded-box bg-base-200 flex items-start gap-3 p-3" data-testid="snapshot">
							<span class="min-w-0 flex-1">
								<span class="block font-semibold">
									{new Date(snapshot.createdAt).toLocaleString()}
								</span>
								<span class="block text-sm">{REASONS[snapshot.reason] ?? snapshot.reason}</span>
								<span class="block text-xs opacity-70">{contents(snapshot)}</span>
								<span class="block text-xs opacity-70">
									Made by {snapshot.own ? 'this device' : deviceNames[snapshot.device]} · {places(
										snapshot
									)}
								</span>
							</span>
							{#if snapshot.own}
								<label class="flex shrink-0 cursor-pointer items-center gap-1 text-sm">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										checked={snapshot.keep}
										onchange={(e) => toggleKeep(snapshot, e.currentTarget.checked)}
									/>
									Keep
								</label>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			<HistorySettings />
		</div>
	</section>
</main>
