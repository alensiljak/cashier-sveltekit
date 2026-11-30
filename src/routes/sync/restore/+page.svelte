<script lang="ts">
	/**
	 * Opens a source and browses it (doc/backup.md#the-browser). A file is chosen here; a snapshot,
	 * remote storage or a peer is opened from its own page (History, S3/WebDAV, Peer Sync), which
	 * sets `pendingSource` and navigates here.
	 */
	import { onMount } from 'svelte';
	import FileUpIcon from '@lucide/svelte/icons/file-up';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import SourceBrowser from '#lib/components/SourceBrowser.svelte';
	import RestoredDeviceNotice from '#lib/components/RestoredDeviceNotice.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import * as BackupService from '#lib/services/backup';
	import { openFileSource } from '#lib/services/source';
	import { pendingSource } from '#lib/services/pendingSource';
	import type { SourceInfo } from '#lib/services/source';
	import Notifier from '#lib/utils/notifier';

	let source = $state<SourceInfo>();
	let fileInput = $state<HTMLInputElement>();
	let lockedFile = $state<{
		name: string;
		bytes: Uint8Array<ArrayBuffer>;
		lock: BackupService.FileLock;
	}>();
	let fileKey = $state('');
	let busy = $state(false);

	onMount(() => {
		pendingSource.update((pending) => {
			if (pending) source = pending;
			return null;
		});
	});

	async function openFile(name: string, bytes: Uint8Array<ArrayBuffer>, key?: string) {
		const { content, compressed, encrypted } = await BackupService.decodeBackup(bytes, key);
		const openedWithSecurityKey = encrypted && BackupService.fileLock(bytes) === 'securityKey';
		source = {
			...(await openFileSource(name, content)),
			file: { compressed, encrypted, openedWithSecurityKey }
		};
		lockedFile = undefined;
		fileKey = '';
	}

	async function onFileChosen(file: File | undefined) {
		if (!file) return;
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			const lock = BackupService.fileLock(bytes);
			if (lock) lockedFile = { name: file.name, bytes, lock };
			else await openFile(file.name, bytes);
		} catch (e) {
			Notifier.error(`Cannot open this file: ${e instanceof Error ? e.message : e}`);
		}
	}

	async function unlockFile() {
		const file = lockedFile;
		if (!file || !fileKey) return;
		busy = true;
		try {
			await openFile(file.name, file.bytes, fileKey);
		} catch (e) {
			if (!(e instanceof BackupService.WrongFileKeyError)) lockedFile = undefined;
			Notifier.error(`Cannot open this file: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}
</script>

{#if source}
	<SourceBrowser {source} onclose={() => (source = undefined)} />
{:else}
	<main>
		<Toolbar title="Restore">
			{#snippet actions()}
				<HelpButton topic="backup" />
			{/snippet}
		</Toolbar>
		<div class="mx-auto max-w-2xl p-4">
			<RestoredDeviceNotice />
			<p class="text-sm opacity-70">
				Choose a backup file to see what it holds and restore from it. Opening it changes nothing.
				To restore from a snapshot, your remote storage or another device, open it from History, S3,
				WebDAV or Peer Sync.
			</p>
			<input
				id="restore-file"
				bind:this={fileInput}
				type="file"
				name="files"
				accept=".json,.gz,.enc,application/json,application/gzip,application/octet-stream"
				class="hidden"
				onchange={(e) => {
					const target = e.target as HTMLInputElement;
					void onFileChosen(target.files?.[0]);
					target.value = '';
				}}
			/>
			{#if lockedFile}
				<form
					class="card border-base-300 mt-3 space-y-3 border p-3"
					aria-label="Encrypted file"
					onsubmit={(e) => {
						e.preventDefault();
						void unlockFile();
					}}
				>
					<p class="font-semibold break-all">{lockedFile.name}</p>
					<label class="block text-sm" for="file-key">
						{lockedFile.lock === 'securityKey'
							? 'Encrypted with a security key. Enter the one it was saved with.'
							: 'Encrypted with a passphrase of its own. Enter it.'}
					</label>
					<input
						id="file-key"
						type="password"
						autocomplete="off"
						class="input input-bordered w-full font-mono"
						bind:value={fileKey}
					/>
					<div class="flex justify-end gap-4">
						<button
							type="button"
							class="btn btn-ghost"
							disabled={busy}
							onclick={() => (lockedFile = undefined)}
						>
							Cancel
						</button>
						<button type="submit" class="btn btn-primary" disabled={busy || !fileKey}>
							{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
							Open
						</button>
					</div>
				</form>
			{:else}
				<center class="pt-4">
					<button
						type="button"
						class="btn btn-secondary rounded"
						disabled={busy}
						onclick={() => fileInput?.click()}
					>
						<FileUpIcon />
						<span>Choose a file…</span>
					</button>
				</center>
			{/if}
		</div>
	</main>
{/if}
