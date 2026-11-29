<script lang="ts">
	import { onMount } from 'svelte';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import RestoredDeviceNotice from '#lib/components/RestoredDeviceNotice.svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import EvictionNotices from '#lib/components/EvictionNotices.svelte';
	import Notifier from '#lib/utils/notifier';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import { trustDevice } from '#lib/sync/ydocDevices';
	import { unseenDevices, UNSEEN_WINDOW_MS } from '#lib/sync/lastSeen';
	import { configuredFolders, loadWebDavSettings } from '#lib/services/folder/folders';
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

	const devices = $derived(self ? listDevices(self, presence.trustedPeers, listings) : []);

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	/** The trusted devices need no connection, so they are shown before the folders are read. */
	async function load() {
		loading = true;
		try {
			await peerConnection.ensureInit();
			await presence.reloadTrustedPeers();
			self = await loadSelfDevice();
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

	let deleting = $state.raw<ListedDevice | null>(null);

	const webDavPlace = (d: ListedDevice) => d.places.find((p) => p.channel === 'webdav');

	async function confirmDelete() {
		if (!deleting) return;
		const d = deleting;
		deleting = null;
		try {
			const dav = await loadWebDavSettings();
			if (!dav?.url) throw new Error('WebDAV is not configured');
			const { WebDavClient } = await import('#lib/utils/webdav');
			const { forgetWebDavDevice } = await import('#lib/services/webdavDelta');
			const client = new WebDavClient(dav.url, dav.username, dav.password);
			let deleted = 0;
			for (const id of webDavPlace(d)?.ids ?? []) {
				deleted += (await forgetWebDavDevice(client, id)).deleted;
			}
			Notifier.success(`${deleted} file(s) of ${nameOf(d)} deleted`);
		} catch (e) {
			Notifier.error(`Delete error: ${message(e)}`);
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

	let evictDialog = $state<HTMLDialogElement>();
	let evicting = $state<Trusted | null>(null);
	let evictError = $state('');

	let evictCleanUp = $state(true);
	let evictHasBucket = $state(false);
	let evictBusy = $state(false);

	async function startEvict(tp: Trusted) {
		const { loadS3Config, isS3Configured } = await import('#lib/services/s3Config');
		const cfg = await loadS3Config();
		evictHasBucket = isS3Configured(cfg) && navigator.onLine;
		evictCleanUp = true;
		evicting = tp;
		evictError = '';
		evictDialog?.showModal();
	}

	async function confirmEvict() {
		if (!evicting) return;
		evictBusy = true;
		try {
			if (evictHasBucket && evictCleanUp) {
				// While it is still trusted: what it uploaded is merged and kept first, then its files go.
				const { loadS3Config } = await import('#lib/services/s3Config');
				const { forgetBucketDevice } = await import('#lib/services/s3CrdtSync');
				await forgetBucketDevice((await loadS3Config())!, evicting.id);
			}
			await presence.evictPeer(evicting.id);
			Notifier.info(`${evicting.name} evicted`);
			evictDialog?.close();
			evicting = null;
			void load();
		} catch (e) {
			evictError = message(e);
		} finally {
			evictBusy = false;
		}
	}

	let unseenDialog = $state<HTMLDialogElement>();
	const unseen = $derived(unseenDevices(presence.trustedPeers));

	async function removeUnseen() {
		const ids = unseen.map((p) => p.id);
		for (const id of ids) await presence.removeTrust(id);
		Notifier.info(`Removed ${ids.length} device(s)`);
		unseenDialog?.close();
	}

	let removeDialog = $state<HTMLDialogElement>();
	let removing = $state<Trusted | null>(null);
	let cleanUp = $state(true);
	let busy = $state(false);
	let failure = $state('');

	/** Removes the trust at once, or asks first when the device may have left data in the S3 bucket. */
	async function startRemove(tp: Trusted) {
		const { loadS3Config, isS3Configured } = await import('#lib/services/s3Config');
		const cfg = await loadS3Config();
		if (!isS3Configured(cfg) || !navigator.onLine) {
			await removeTrust(tp.id);
			return;
		}
		removing = tp;
		cleanUp = true;
		failure = '';
		removeDialog?.showModal();
	}

	async function removeTrust(persistentId: string) {
		await presence.removeTrust(persistentId);
		Notifier.info('Trust removed');
	}

	async function confirmRemove() {
		if (!removing) return;
		busy = true;
		failure = '';
		try {
			if (cleanUp) {
				const { loadS3Config } = await import('#lib/services/s3Config');
				const { forgetBucketDevice } = await import('#lib/services/s3CrdtSync');
				const { deleted } = await forgetBucketDevice((await loadS3Config())!, removing.id);
				Notifier.info(`Removed ${deleted} object(s) of the device from the bucket`);
			}
			await removeTrust(removing.id);
			removeDialog?.close();
			removing = null;
			void load();
		} catch (e) {
			// The device is still trusted, so its data can be merged once the problem is fixed.
			failure = message(e);
		} finally {
			busy = false;
		}
	}

	async function removeWithoutCleanUp() {
		if (!removing) return;
		await removeTrust(removing.id);
		removeDialog?.close();
		removing = null;
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Devices">
		{#snippet actions()}
			<HelpButton topic="devices" />
		{/snippet}
	</Toolbar>

	<section class="flex-1 overflow-y-auto touch-pan-y p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			<RestoredDeviceNotice />
			<EvictionNotices {presence} />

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
					{@const tp = d.peer}
					{@const peerText = peerPlace(d)}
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
										<span class="badge badge-error badge-sm">evicted</span>
									{/if}
								{/if}
							</p>
							{#if tp?.announcedName && tp.announcedName !== tp.name}
								<p class="text-xs opacity-60">Calls itself "{tp.announcedName}"</p>
							{/if}
							{#if tp?.addedBy}
								{@const introducer = presence.trustedPeers.find(
									(p) => p.id === tp.addedBy || p.legacyIds?.includes(tp.addedBy!)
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
								<button class="btn btn-ghost btn-sm text-error" onclick={() => startRemove(tp)}>
									Remove
								</button>
								{#if tp.publicKey}
									<button class="btn btn-ghost btn-sm text-error" onclick={() => startEvict(tp)}>
										Evict
									</button>
								{/if}
							{:else if !d.self}
								<button class="btn btn-outline btn-sm" onclick={() => startTrust(d)}>
									<UserCheckIcon size={14} />
									{d.info.replaces ? 'Replace' : 'Trust'}
								</button>
							{/if}
							{#if !d.self && webDavPlace(d)}
								<button class="btn btn-ghost btn-sm text-error" onclick={() => (deleting = d)}>
									Delete WebDAV files
								</button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>

			{#if unseen.length > 0}
				<button class="btn btn-outline btn-sm" onclick={() => unseenDialog?.showModal()}>
					Remove devices not seen for {UNSEEN_WINDOW_MS / 86400000}+ days ({unseen.length})
				</button>
			{/if}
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

	{#if deleting}
		<div class="modal modal-open">
			<div class="modal-box">
				<h3 class="text-lg font-bold">Delete WebDAV files?</h3>
				<p class="py-4 text-sm">
					The files of <strong>{nameOf(deleting)}</strong> will be removed from the WebDAV folder.
					{#if deleting.peer}
						What it uploaded is merged here first and kept for the other devices.
					{:else}
						It is not trusted, so what it uploaded is not merged.
					{/if}
					Records already merged into this device stay here.
				</p>
				<div class="modal-action">
					<button class="btn btn-ghost" onclick={() => (deleting = null)}>Cancel</button>
					<button class="btn btn-error" onclick={confirmDelete}>Delete</button>
				</div>
			</div>
			<button class="modal-backdrop" aria-label="Close" onclick={() => (deleting = null)}></button>
		</div>
	{/if}

	<dialog bind:this={unseenDialog} class="modal">
		<div class="modal-box">
			<h3 class="text-lg font-bold">Remove unseen devices?</h3>
			<p class="py-3 text-sm">
				These devices have not been seen for over {UNSEEN_WINDOW_MS / 86400000} days. They are removed
				from this device only; data they uploaded stays in the S3 bucket or WebDAV folder. A removed device
				can be paired again. For a lost or stolen device, use Evict instead.
			</p>
			<ul class="space-y-1 pb-3 text-sm">
				{#each unseen as tp (tp.id)}
					<li class="flex items-baseline justify-between gap-2">
						<DeviceLabel name={tp.name} fingerprint={tp.fingerprint} />
						<span class="text-xs opacity-60">{formatDate(tp.lastSeen || tp.trustedAt)}</span>
					</li>
				{/each}
			</ul>
			<div class="modal-action">
				<button class="btn btn-ghost" onclick={() => unseenDialog?.close()}>Cancel</button>
				<button class="btn btn-error" onclick={removeUnseen}>Remove {unseen.length}</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop"><button aria-label="Close">close</button></form>
	</dialog>

	<dialog bind:this={evictDialog} class="modal" onclose={() => (evicting = null)}>
		<div class="modal-box">
			<h3 class="text-lg font-bold">Evict {evicting?.name}?</h3>
			<p class="py-3 text-sm">
				Use this for a lost or stolen device. Every trusted device that hears of it stops trusting
				{evicting?.name}: nothing is merged from it or served to it, and nobody introduces it. A
				device that is offline learns of it when it next connects.
			</p>
			<p class="pb-3 text-sm opacity-70">
				It keeps the data it already has. Change the S3/WebDAV credentials, and your security key,
				as well if it holds them. To bring it back, pair with it again on each device.
			</p>
			{#if evictHasBucket}
				<label class="flex cursor-pointer items-start gap-2 pb-3">
					<input type="checkbox" class="checkbox checkbox-sm mt-0.5" bind:checked={evictCleanUp} />
					<span class="text-sm">
						Also delete its data from the S3 bucket. What it uploaded is merged here and kept for
						the other devices first.
					</span>
				</label>
			{/if}
			<p class="pb-3 text-xs opacity-60">
				The eviction is also written to the S3 bucket or WebDAV folder at the next sync, for devices
				that are not online together.
			</p>
			{#if evictError}<p class="text-error text-sm">{evictError}</p>{/if}
			<div class="modal-action">
				<button class="btn btn-ghost" disabled={evictBusy} onclick={() => evictDialog?.close()}>
					Cancel
				</button>
				<button class="btn btn-error" disabled={evictBusy} onclick={confirmEvict}>
					{#if evictBusy}<span class="loading loading-spinner loading-sm"></span>{/if}
					Evict
				</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop"><button aria-label="Close">close</button></form>
	</dialog>

	<dialog bind:this={removeDialog} class="modal" onclose={() => (removing = null)}>
		<div class="modal-box">
			<h3 class="text-lg font-bold">Remove {removing?.name}?</h3>
			<p class="py-3 text-sm">
				Its data will no longer be merged on this device. The S3 bucket may still hold what it
				uploaded.
			</p>
			<label class="flex cursor-pointer items-start gap-2">
				<input type="checkbox" class="checkbox checkbox-sm mt-0.5" bind:checked={cleanUp} />
				<span class="text-sm">
					Also delete its data from the S3 bucket. What it uploaded is merged here and kept for the
					other devices first; its own files and manifest are then deleted.
				</span>
			</label>
			{#if failure}
				<p class="text-error mt-3 text-sm">{failure}</p>
			{/if}
			<div class="modal-action">
				<button class="btn btn-ghost" disabled={busy} onclick={() => removeDialog?.close()}>
					Cancel
				</button>
				{#if failure}
					<button class="btn btn-warning" disabled={busy} onclick={removeWithoutCleanUp}>
						Remove anyway
					</button>
				{/if}
				<button class="btn btn-error" disabled={busy} onclick={confirmRemove}>
					{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
					Remove
				</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop"><button aria-label="Close">close</button></form>
	</dialog>
</main>
