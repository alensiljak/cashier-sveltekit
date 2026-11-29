<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import SaveIcon from '@lucide/svelte/icons/save';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import HistorySettings from '#lib/components/HistorySettings.svelte';
	import db from '#lib/data/db';
	import {
		listSnapshots,
		onSnapshotSaved,
		parseSnapshotName,
		saveSnapshotNow,
		setKeep,
		type Snapshot,
		type SnapshotReason
	} from '#lib/services/history/history';
	import { copyLocations, listCopies } from '#lib/services/history/copies';
	import { configuredFolders } from '#lib/services/folder/folders';
	import type { Folder } from '#lib/services/folder/storage';
	import { openChannelSnapshotSource, openSnapshotSource } from '#lib/services/source';
	import { pendingSource } from '#lib/services/pendingSource';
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
	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };

	/** A row of the list: a snapshot this device has, or one only a channel holds. */
	interface Row {
		name: string;
		createdAt: string;
		device: string;
		reason?: SnapshotReason;
		counts?: Snapshot['counts'];
		keep?: boolean;
		own: boolean;
		/** On this device. */
		local: boolean;
		channels: Folder['channel'][];
	}

	let rows = $state<Row[]>();
	let deviceNames = $state<Record<string, string>>({});
	let saving = $state(false);
	let opening = $state<string>();
	let folders = $state<Folder[]>([]);

	const places = (row: Row): string => {
		const channels = row.channels.map((c) => CHANNELS[c]);
		const parts: string[] = [];
		if (row.local) parts.push('On this device');
		if (channels.length) parts.push(`Uploaded to ${channels.join(' and ')}`);
		return parts.join(' · ') || 'Not uploaded';
	};

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	async function load() {
		try {
			const [list, peers, configured] = await Promise.all([
				listSnapshots(),
				db.peers.toArray(),
				configuredFolders()
			]);
			folders = configured;
			const copies = await copyLocations();
			const byName = new Map<string, Row>(
				list.map((s) => [
					s.name,
					{
						name: s.name,
						createdAt: s.createdAt,
						device: s.device,
						reason: s.reason,
						counts: s.counts,
						keep: s.keep,
						own: s.own,
						local: true,
						channels: copies.get(s.name) ?? []
					}
				])
			);
			for (const folder of configured) {
				let names: string[];
				try {
					names = await listCopies(folder);
				} catch {
					continue;
				}
				for (const name of names) {
					const existing = byName.get(name);
					if (existing) {
						if (!existing.channels.includes(folder.channel)) existing.channels.push(folder.channel);
						continue;
					}
					const parsed = parseSnapshotName(name);
					if (!parsed) continue;
					byName.set(name, {
						name,
						createdAt: parsed.createdAt,
						device: parsed.device,
						own: false,
						local: false,
						channels: [folder.channel]
					});
				}
			}
			const sorted = [...byName.values()].sort((a, b) => b.name.localeCompare(a.name));
			deviceNames = Object.fromEntries(
				sorted.map((r) => [r.device, peerOf(peers, r.device)?.name ?? r.device.slice(0, 8)])
			);
			rows = sorted;
		} catch (e) {
			rows = [];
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

	async function toggleKeep(row: Row, keep: boolean) {
		try {
			await setKeep(row.name, keep);
		} catch (e) {
			Notifier.error(`Could not change Keep: ${message(e)}`);
		}
		await load();
	}

	async function open(row: Row) {
		opening = row.name;
		try {
			const source = row.local
				? await openSnapshotSource(row.name)
				: await openChannelSnapshotSource(
						folders.find((f) => row.channels.includes(f.channel))!,
						row.name
					);
			pendingSource.set(source);
			await goto('/sync/restore');
		} catch (e) {
			Notifier.error(`Could not open the snapshot: ${message(e)}`);
		} finally {
			opening = undefined;
		}
	}

	const contents = (row: Row) =>
		row.counts
			? `Shared settings: ${row.counts.settings} · Working set: ${row.counts.workingSet} · Scheduled: ${row.counts.scx}`
			: undefined;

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

			{#if rows?.length === 0}
				<p class="text-center text-sm opacity-70">There are no snapshots yet.</p>
			{:else if rows}
				<ul class="space-y-2">
					{#each rows as row (row.name)}
						<li class="rounded-box bg-base-200 flex items-start gap-3 p-3" data-testid="snapshot">
							<span class="min-w-0 flex-1">
								<span class="block font-semibold">
									{new Date(row.createdAt).toLocaleString()}
								</span>
								{#if row.reason}
									<span class="block text-sm">{REASONS[row.reason] ?? row.reason}</span>
								{/if}
								{#if contents(row)}
									<span class="block text-xs opacity-70">{contents(row)}</span>
								{/if}
								<span class="block text-xs opacity-70">
									Made by {row.own ? 'this device' : deviceNames[row.device]} · {places(row)}
								</span>
							</span>
							<button
								type="button"
								class="btn btn-ghost btn-sm shrink-0"
								disabled={opening === row.name}
								onclick={() => open(row)}
							>
								{#if opening === row.name}
									<span class="loading loading-spinner loading-xs"></span>
								{:else}
									<FolderOpenIcon size={16} />
								{/if}
								Open
							</button>
							{#if row.own && row.local}
								<label class="flex shrink-0 cursor-pointer items-center gap-1 text-sm">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										checked={row.keep}
										onchange={(e) => toggleKeep(row, e.currentTarget.checked)}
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
