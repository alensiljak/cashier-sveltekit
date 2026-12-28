<script lang="ts">
	import { onMount } from 'svelte';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import Notifier from '#lib/utils/notifier';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import { trustDevice } from '#lib/sync/ydocDevices';
	import RemoveDeviceDialog from '#lib/components/RemoveDeviceDialog.svelte';
	import PendingRemovals from '#lib/components/PendingRemovals.svelte';
	import CheckDeviceDialog from '#lib/components/CheckDeviceDialog.svelte';
	import { goto } from '$app/navigation';
	import { openPeerSource } from '#lib/services/source';
	import { pendingSource } from '#lib/services/pendingSource';
	import { heldSections } from '#lib/services/sourceInfo';
	import { listPendingCleanUps, type PendingCleanUp } from '#lib/services/removal';
	import { configuredFolders } from '#lib/services/folder/folders';
	import type { Folder } from '#lib/services/folder/storage';
	import {
		describeUse,
		listDevices,
		listFolderDevices,
		loadSelfDevice,
		type FolderListing,
		type ListedDevice,
		type SelfDevice
	} from '#lib/services/devices';

	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };

	// Shared singleton. Only its stored identity and trusted list are loaded here; it does not
	// connect, so this works when Peer Sync is not in use.
	const presence = peerConnection.presence;

	let self = $state.raw<SelfDevice>();
	let listings = $state.raw<FolderListing[]>([]);
	/** Why a folder's devices could not be listed. */
	let problems = $state<string[]>([]);
	let loading = $state(false);
	let pending = $state.raw<PendingCleanUp[]>([]);

	const devices = $derived(self ? listDevices(self, presence.trustedPeers, listings) : []);

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	/** The trusted devices need no connection, so they are shown before the folders are read. */
	async function load() {
		loading = true;
		try {
			await peerConnection.ensureInit();
			await presence.reloadTrustedPeers();
			await presence.reloadRevocations();
			self = await loadSelfDevice();
			pending = await listPendingCleanUps();
			const folders: Folder[] = await configuredFolders();
			const results = await Promise.allSettled(folders.map(listFolderDevices));
			listings = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
			problems = results.flatMap((r, i) =>
				r.status === 'rejected' ? [`Could not read ${folders[i].label}: ${message(r.reason)}`] : []
			);
			// The listings move "last seen" of the trusted devices forward.
			await presence.reloadTrustedPeers();
		} catch (e) {
			Notifier.error(`Could not list the devices: ${message(e)}`);
		} finally {
			loading = false;
		}
	}

	onMount(() => void load());

	const nameOf = (d: ListedDevice): string =>
		d.self
			? presence.myName
			: (d.peer?.name ?? d.info.announcedName ?? `Device ${d.id.slice(0, 6)}`);

	/** What Peer Sync, which keeps no files, knows about a trusted device. */
	function peerPlace(d: ListedDevice): string {
		if (!d.peer) return '';
		const parts: string[] = [];
		if (presence.groupId && d.peer.syncGroupId === presence.groupId) {
			parts.push('in this sync group');
		}
		if (presence.activePeerList.some((p) => p.persistentId === d.id && p.isTrusted)) {
			parts.push('online now');
		}
		return parts.join(', ');
	}

	function formatDate(date: Date | string | null | undefined): string {
		return date ? new Date(date).toLocaleString() : '—';
	}

	async function setReadOnly(persistentId: string, value: boolean) {
		await presence.setReadOnly(persistentId, value);
		Notifier.info(value ? 'Its data will be ignored' : 'Two-way sync restored');
	}

	type Trusted = (typeof presence.trustedPeers)[number];

	let trusting = $state.raw<ListedDevice | null>(null);
	let trustName = $state('');

	function startTrust(d: ListedDevice) {
		trusting = d;
		trustName = d.info.replaces?.name ?? nameOf(d);
	}

	async function confirmTrust() {
		if (!trusting) return;
		const d = trusting;
		trusting = null;
		try {
			// With the key from its device record, the trusted device is a checked one.
			await trustDevice(d.id, trustName, d.info.publicKey, d.info.previousId);
			Notifier.success(d.info.replaces ? 'Device replaced' : 'Device trusted');
		} catch (e) {
			Notifier.error(message(e));
		}
		await load();
	}

	let renaming = $state<string | null>(null);
	let renameText = $state('');

	function startRename(tp: Trusted) {
		renaming = tp.id;
		renameText = tp.name;
	}

	async function saveRename(tp: Trusted) {
		await presence.renamePeer(tp.id, renameText);
		renaming = null;
	}

	/** Every ID it has data under. */
	const idsOf = (d: ListedDevice) => [...new Set([d.id, ...d.places.flatMap((p) => p.ids)])];

	// Looking at a listed device (doc/backup.md#looking-at-a-listed-device).
	let checking = $state.raw<ListedDevice | null>(null);
	/** The ID of the device being opened. */
	let opening = $state('');

	/** Set while a trusted device is in the Peer Sync room. */
	const onlineId = (d: ListedDevice) =>
		!d.self && d.peer ? presence.onlineTrysteroId(d.id) : null;

	/** Whether it has changes in files of its own, which the check can count. */
	const hasChanges = (d: ListedDevice) => !d.self && d.places.some((p) => p.use.stores.length > 0);

	async function openDevice(d: ListedDevice, trysteroId: string) {
		opening = d.id;
		try {
			const source = await openPeerSource(trysteroId, nameOf(d));
			if (heldSections(source).length === 0) {
				Notifier.error(`${nameOf(d)} gave no data.`);
				return;
			}
			pendingSource.set(source);
			await goto('/sync/restore');
		} catch (e) {
			Notifier.error(`Could not open ${nameOf(d)}: ${message(e)}`);
		} finally {
			opening = '';
		}
	}

	let removing = $state.raw<ListedDevice | null>(null);

	function onRemoveClosed(removed: boolean) {
		removing = null;
		if (removed) void load();
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Devices">
		{#snippet actions()}
			<HelpButton topic="devices" />
		{/snippet}
	</Toolbar>

	<section class="flex-1 touch-pan-y overflow-y-auto p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			<PendingRemovals {pending} onchange={load} />

			<div class="flex items-center justify-between gap-2">
				<p class="text-xs opacity-60">
					Data is merged only from trusted devices. If other devices have uploaded shared settings,
					trust at least one of them, or yours are not synced.
				</p>
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-square shrink-0"
					aria-label="Refresh"
					title="Refresh"
					disabled={loading}
					onclick={load}
				>
					<RefreshCwIcon size={16} class={loading ? 'animate-spin' : ''} />
				</button>
			</div>

			{#each problems as problem (problem)}
				<p class="text-warning text-sm">{problem}</p>
			{/each}

			<ul class="space-y-2">
				{#each devices as d (d.id)}
					{const tp = $derived(d.peer)}
					{const peerText = $derived(peerPlace(d))}
					<li class="rounded-box bg-base-200 flex items-start gap-2 p-3" data-testid="device">
						<div class="min-w-0 flex-1">
							{#if tp && renaming === tp.id}
								<form
									class="flex items-center gap-1"
									onsubmit={(e) => {
										e.preventDefault();
										saveRename(tp);
									}}
								>
									<input
										class="input input-sm input-bordered min-w-0 flex-1"
										aria-label="Name for this device"
										placeholder={tp.announcedName ?? 'Name'}
										bind:value={renameText}
									/>
									<button type="submit" class="btn btn-primary btn-sm">Save</button>
									<button
										type="button"
										class="btn btn-ghost btn-sm"
										onclick={() => (renaming = null)}
									>
										Cancel
									</button>
								</form>
							{:else}
								<p class="flex items-baseline text-sm font-semibold">
									<DeviceLabel name={nameOf(d)} fingerprint={d.fingerprint} />
								</p>
							{/if}
							<p class="flex flex-wrap gap-1 py-1">
								{#if d.self}
									<span class="badge badge-primary badge-sm">this device</span>
								{:else if tp}
									<span class="badge badge-success badge-sm">trusted</span>
									{#if tp.readOnly}<span class="badge badge-neutral badge-sm">read-only</span>{/if}
								{:else}
									<span class="badge badge-warning badge-sm">not trusted</span>
									{#if presence.evicted.has(d.id)}
										<span class="badge badge-error badge-sm">removed</span>
									{/if}
								{/if}
							</p>
							{#if tp?.announcedName && tp.announcedName !== tp.name}
								<p class="text-xs opacity-60">Calls itself "{tp.announcedName}"</p>
							{/if}
							{#if tp?.addedBy}
								{const introducer = $derived(
									presence.trustedPeers.find(
										(p) => p.id === tp.addedBy || p.legacyIds?.includes(tp.addedBy!)
									)
								)}
								<p class="text-xs opacity-60">
									Trusted on the introduction of {introducer?.name ?? 'a device since removed'}
								</p>
							{/if}
							{#if tp && !tp.publicKey}
								<p class="text-warning text-xs">
									Not verified by a key. Pair it again on the Peer Sync page to use Peer Sync with
									it.
								</p>
							{/if}
							{#if !d.self}
								<p class="text-xs opacity-60">Last activity: {formatDate(d.lastActivity)}</p>
							{/if}
							{#if tp}
								<p class="text-xs opacity-40">Trusted: {formatDate(tp.trustedAt)}</p>
							{/if}
							<ul class="pt-1 text-xs opacity-70">
								{#each d.places as place (place.channel)}
									<li>{CHANNELS[place.channel]}: {describeUse(place.use)}</li>
								{/each}
								{#if peerText}
									<li>Peer Sync: {peerText}</li>
								{/if}
							</ul>
							{#if onlineId(d) || hasChanges(d)}
								{const online = $derived(onlineId(d))}
								<div class="flex flex-wrap gap-2 py-1">
									{#if online}
										<button
											class="btn btn-outline btn-xs"
											title="Browse its current data, without merging it"
											disabled={!!opening}
											onclick={() => openDevice(d, online)}
										>
											{#if opening === d.id}
												<span class="loading loading-spinner loading-xs"></span>
											{/if}
											Open
										</button>
									{/if}
									{#if hasChanges(d)}
										<button class="btn btn-outline btn-xs" onclick={() => (checking = d)}>
											Check for unmerged records
										</button>
									{/if}
								</div>
							{/if}
							{#if tp}
								<label class="mt-1 flex cursor-pointer items-center gap-2">
									<input
										type="checkbox"
										class="toggle toggle-sm toggle-warning bg-transparent bg-none"
										checked={!!tp.readOnly}
										aria-label="Read-only: ignore data from {tp.name}"
										onchange={(e) => setReadOnly(tp.id, e.currentTarget.checked)}
									/>
									<span class="text-xs opacity-60">Read-only (ignore its data)</span>
								</label>
							{/if}
						</div>
						<div class="flex shrink-0 flex-col items-end gap-1">
							{#if tp}
								<button class="btn btn-ghost btn-sm" onclick={() => startRename(tp)}>Rename</button>
							{:else if !d.self}
								<button class="btn btn-outline btn-sm" onclick={() => startTrust(d)}>
									<UserCheckIcon size={14} />
									{d.info.replaces ? 'Replace' : 'Trust'}
								</button>
							{/if}
							{#if !d.self}
								<button class="btn btn-ghost btn-sm text-error" onclick={() => (removing = d)}>
									Remove
								</button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		</div>
	</section>

	{#if trusting}
		<div class="modal modal-open">
			<div class="modal-box">
				<h3 class="text-lg font-bold">
					{trusting.info.replaces ? 'Replace trusted device' : 'Trust device'}
				</h3>
				{#if trusting.info.replaces}
					<p class="py-2 text-sm">
						This device says it is <strong>{trusting.info.replaces.name}</strong>, which you trust
						already, and has a new identity. If the name and fingerprint below are right, trusting
						it replaces that record.
					</p>
				{:else}
					<p class="py-2 text-sm">Records from this device will be merged into your data.</p>
				{/if}
				<p class="pb-2 text-sm">
					<span class="flex items-baseline">
						<DeviceLabel
							name={trusting.info.announcedName ?? 'Unnamed device'}
							fingerprint={trusting.fingerprint}
						/>
					</span>
					{#if !trusting.info.publicKey}
						<span class="text-base-content/60 text-xs">
							No key of this device could be read (an older app version, or the storage could not be
							opened), so it cannot be checked.
						</span>
					{/if}
				</p>
				<input
					class="input input-bordered w-full"
					bind:value={trustName}
					aria-label="Device name"
				/>
				<div class="modal-action">
					<button class="btn btn-ghost" onclick={() => (trusting = null)}>Cancel</button>
					<button class="btn btn-primary" onclick={confirmTrust}>Trust</button>
				</div>
			</div>
			<button class="modal-backdrop" aria-label="Close" onclick={() => (trusting = null)}></button>
		</div>
	{/if}

	{#if checking}
		<CheckDeviceDialog
			ids={idsOf(checking)}
			name={nameOf(checking)}
			fingerprint={checking.fingerprint}
			trusted={!!checking.peer}
			onclose={() => (checking = null)}
		/>
	{/if}

	{#if removing}
		<RemoveDeviceDialog
			deviceId={removing.id}
			ids={idsOf(removing)}
			name={nameOf(removing)}
			fingerprint={removing.fingerprint}
			onclose={onRemoveClosed}
		/>
	{/if}
</main>
