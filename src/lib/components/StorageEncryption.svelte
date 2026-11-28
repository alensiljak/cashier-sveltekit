<script lang="ts">
	/**
	 * The encryption choice of one channel, on its configuration page
	 * (doc/backup.md#encryption-in-remote-storage). Storage that is in use says what it is, and
	 * changing the choice converts its files. New storage gets the choice made here.
	 */
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import {
		acceptReadable,
		folderStatus,
		openFolder,
		setFolderEncryption,
		type Folder,
		type FolderStatus
	} from '#lib/services/folder/storage';
	import { saveSecurityKey } from '#lib/services/securityKey';
	import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
	import Notifier from '#lib/utils/notifier';

	interface Props {
		/** The folder of the saved connection, or null while there is none. */
		folder: () => Promise<Folder | null>;
		/** The choice saved with the connection. */
		choice: boolean;
		onchoice: (encrypt: boolean) => Promise<void>;
		/** Changes when the saved connection does, to look at the storage again. */
		connection: string;
	}

	let { folder, choice, onchoice, connection }: Props = $props();

	let status = $state<FolderStatus | null>(null);
	let statusError = $state('');
	let confirming = $state<boolean | null>(null);
	let askKey = $state(false);
	let busy = $state(false);
	let progress = $state('');
	let error = $state('');

	const encrypted = $derived(
		status === 'encrypted' ? true : status === 'readable' ? false : choice
	);
	/** The storage waits for something to be sorted out first. */
	const unsettled = $derived(
		status === 'earlier' || status === 'converting' || status === 'unmarked'
	);

	async function check() {
		statusError = '';
		try {
			const target = await folder();
			status = target ? await folderStatus(target) : null;
		} catch (e) {
			status = null;
			statusError = e instanceof Error ? e.message : String(e);
		}
	}

	$effect(() => {
		void connection;
		void check();
	});

	async function toggle() {
		error = '';
		await check();
		const next = !encrypted;
		if (unsettled) return;
		if (status === 'encrypted' || status === 'readable') confirming = next;
		else await onchoice(next);
	}

	async function convert() {
		const next = confirming;
		if (next === null) return;
		if (next && !(await deviceSettings.get<string>(DeviceSettingKeys.securityKey))) {
			askKey = true;
			return;
		}
		busy = true;
		error = '';
		try {
			const target = await folder();
			if (!target) return;
			// The user is changing it here, so a storage found unencrypted needs no second question.
			if (next) await acceptReadable(target);
			await setFolderEncryption(target, next, (done, total) => {
				progress = `${done} of ${total} files`;
			});
			await onchoice(next);
			confirming = null;
			Notifier.success(next ? 'The storage is encrypted' : 'The storage is no longer encrypted');
		} catch (e) {
			// Starting again goes on where it stopped.
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
			progress = '';
			await check();
		}
	}

	async function onKey(key: string | undefined) {
		askKey = false;
		if (!key) return;
		try {
			await saveSecurityKey(key);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			return;
		}
		await convert();
	}

	/** Opens the storage, which asks what has to be decided, or goes on with a conversion. */
	async function resolve() {
		try {
			const target = await folder();
			if (target) await openFolder(target);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
		await check();
	}
</script>

<div class="card bg-base-200 shadow-xl">
	<div class="card-body p-4">
		<label class="flex cursor-pointer items-center gap-3">
			<span class="flex-1">
				<span class="font-medium">Encrypt the files</span>
				<span class="text-base-content/50 block text-xs">
					With your security key, before they are uploaded.
					<a class="link" href="/help/storage-encryption">More</a>
				</span>
			</span>
			<input
				type="checkbox"
				class="toggle toggle-primary bg-transparent bg-none"
				checked={encrypted}
				disabled={busy || unsettled}
				onclick={(e) => {
					e.preventDefault();
					void toggle();
				}}
			/>
		</label>
		{#if statusError}
			<p class="text-error text-xs">Could not check the storage: {statusError}</p>
		{:else if status === 'new'}
			<p class="text-base-content/50 text-xs">
				The storage is new. This choice applies when it is first used.
			</p>
		{:else if unsettled}
			<div class="alert alert-warning text-sm">
				<span>
					{status === 'earlier'
						? 'The storage has a passphrase of its own.'
						: status === 'converting'
							? 'The files are being converted.'
							: 'The storage holds files that Cashier cannot place.'}
				</span>
				<button type="button" class="btn btn-sm" onclick={resolve}>Resolve…</button>
			</div>
		{/if}
		{#if error && confirming === null}<p class="text-error text-xs">{error}</p>{/if}
	</div>
</div>

{#if askKey}
	<SecurityKeyDialog purpose="encrypt the storage" onclose={onKey} />
{:else if confirming !== null}
	<div class="modal modal-open" role="dialog" aria-labelledby="convert-title">
		<div class="modal-box space-y-3">
			<h3 id="convert-title" class="text-lg font-bold">
				{confirming ? 'Encrypt the files in the storage?' : 'Decrypt the files in the storage?'}
			</h3>
			<p class="text-sm">
				{#if confirming}
					Every file there is encrypted with your security key, those of other devices included.
				{:else}
					Every file there is stored readable, those of other devices included. Whoever can read the
					storage, its provider included, can then read your data.
				{/if}
			</p>
			<p class="text-sm">
				Your other devices ask before they go on. If this is interrupted, it continues at the next
				sync from this device.
			</p>
			{#if progress}<p class="text-sm opacity-70">{progress}</p>{/if}
			{#if error}<p class="text-error text-sm">{error}</p>{/if}
			<div class="modal-action">
				<button class="btn btn-ghost" disabled={busy} onclick={() => (confirming = null)}>
					Cancel
				</button>
				<button class="btn btn-primary" disabled={busy} onclick={convert}>
					{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
					{confirming ? 'Encrypt' : 'Decrypt'}
				</button>
			</div>
		</div>
	</div>
{/if}
