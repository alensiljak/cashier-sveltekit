<script lang="ts">
	/**
	 * What has to be decided before a channel's storage can be used (see
	 * services/folder/storage.ts). Closing it leaves everything as it is; the next sync asks again.
	 */
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import {
		acceptReadable,
		finishConversion,
		folderStatus,
		opensFolder,
		setFolderEncryption,
		StorageError,
		takeOverEarlier,
		useStorage,
		type FolderStatus
	} from '#lib/services/folder/storage';
	import { storageQuestion } from '#lib/services/folder/storageQuestion';
	import {
		hasSecurityKey,
		MIN_SECURITY_KEY_LENGTH,
		saveSecurityKey,
		verifySecurityKey
	} from '#lib/services/securityKey';
	import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
	import Notifier from '#lib/utils/notifier';

	let status = $state<FolderStatus | null>(null);
	/** This device knows a security key (its hash), and whether the key itself is saved too. */
	let keyKnown = $state(false);
	let keySaved = $state(false);
	let storageKey = $state('');
	let currentKey = $state('');
	let useAsSecurityKey = $state(false);
	let askKey = $state(false);
	let busy = $state(false);
	let progress = $state('');
	let error = $state('');

	// Each question starts with empty fields.
	$effect(() => {
		const question = $storageQuestion;
		status = null;
		storageKey = currentKey = progress = error = '';
		useAsSecurityKey = askKey = busy = false;
		if (question) void load(question);
	});

	async function load(question: StorageError) {
		keyKnown = await hasSecurityKey();
		keySaved = !!(await deviceSettings.get<string>(DeviceSettingKeys.securityKey));
		if (question.issue === 'earlier' && question.folder.channel === 's3') {
			storageKey = (await deviceSettings.get<string>(DeviceSettingKeys.s3EarlierPassphrase)) ?? '';
		}
		try {
			status = await folderStatus(question.folder);
		} catch (e) {
			error = message(e);
		}
	}

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	const onProgress = (done: number, total: number) => (progress = `${done} of ${total} files`);

	/** A key is needed for storage that has none yet: the user sets one, or enters theirs. */
	const needsOwnKey = (q: StorageError) =>
		q.issue === 'needs-key' && (status === 'new' || status === 'unmarked' || status === 'readable');

	function close() {
		storageQuestion.set(null);
	}

	async function run(task: () => Promise<void>, done = 'Done. Sync again.') {
		busy = true;
		error = '';
		try {
			await task();
			close();
			Notifier.success(done);
		} catch (e) {
			// Something else is in the way now: that is what to ask about.
			if (e instanceof StorageError && e.issue !== $storageQuestion?.issue) {
				storageQuestion.set(e);
			} else error = message(e);
		} finally {
			busy = false;
			progress = '';
		}
	}

	/** Saves the key of storage that is encrypted already, after checking that it opens it. */
	function enterKey(question: StorageError) {
		void run(async () => {
			if (storageKey.length < MIN_SECURITY_KEY_LENGTH) {
				throw new Error(`The security key has at least ${MIN_SECURITY_KEY_LENGTH} characters.`);
			}
			if (!(await opensFolder(question.folder, storageKey))) {
				throw new Error('This key does not open the storage.');
			}
			const replaces = keyKnown && !(await verifySecurityKey(storageKey));
			if (replaces && !currentKey) {
				throw new Error('Enter the security key this device has now, too.');
			}
			await saveSecurityKey(storageKey, replaces ? currentKey : undefined);
		});
	}

	function takeOver(question: StorageError) {
		void run(async () => {
			if (!(await opensFolder(question.folder, storageKey))) {
				throw new Error('Wrong passphrase.');
			}
			if (!keySaved) {
				if (!useAsSecurityKey) {
					askKey = true;
					throw new Error('Set or enter your security key first.');
				}
				await saveSecurityKey(storageKey);
			}
			await takeOverEarlier(question.folder, storageKey, onProgress);
		});
	}

	async function onKeyEntered(question: StorageError, key: string | undefined) {
		askKey = false;
		if (!key) return;
		try {
			await saveSecurityKey(key);
		} catch (e) {
			error = message(e);
			return;
		}
		keyKnown = keySaved = true;
		error = '';
		if (question.issue === 'needs-key') {
			close();
			Notifier.success('Security key saved. Sync again.');
		}
	}

	function encrypt(question: StorageError) {
		if (!keySaved) {
			askKey = true;
			return;
		}
		void run(async () => {
			await acceptReadable(question.folder);
			await setFolderEncryption(question.folder, true, onProgress);
		}, 'The storage is encrypted. Sync again.');
	}

	const TITLES: Record<StorageError['issue'], string> = {
		'needs-key': 'Security key needed',
		'wrong-key': 'Enter the key of the storage',
		earlier: 'Storage with a passphrase of its own',
		'turned-off': 'The storage is not encrypted',
		empty: 'The storage is empty',
		replaced: 'The storage was replaced',
		unmarked: 'Unknown files in the storage',
		converting: 'The storage is being converted'
	};
</script>

{#if $storageQuestion}
	{const question = $derived($storageQuestion)}
	{#if askKey || needsOwnKey(question)}
		<SecurityKeyDialog
			purpose="encrypt {question.folder.label}"
			onclose={(key) => {
				if (!key && !askKey) close();
				void onKeyEntered(question, key);
			}}
		/>
	{:else}
		<div class="modal modal-open" role="dialog" aria-labelledby="storage-question-title">
			<div class="modal-box space-y-3">
				<h3 id="storage-question-title" class="flex items-center gap-2 text-lg font-bold">
					<TriangleAlert size={22} class="text-warning shrink-0" />
					{TITLES[question.issue]}
				</h3>
				<p class="text-sm">{question.message}</p>

				{#if status === null && !error}
					<span class="loading loading-spinner loading-sm"></span>
				{:else if question.issue === 'needs-key' || question.issue === 'wrong-key'}
					<input
						type="password"
						autocomplete="off"
						class="input input-bordered w-full"
						placeholder="Security key of the storage"
						aria-label="Security key of the storage"
						bind:value={storageKey}
					/>
					{#if question.issue === 'wrong-key' && keyKnown}
						<input
							type="password"
							autocomplete="off"
							class="input input-bordered w-full"
							placeholder="The key this device has now"
							aria-label="The key this device has now"
							bind:value={currentKey}
						/>
						<p class="text-xs opacity-60">
							Needed to replace it, unless the key above is the one this device has. Your other
							storage that still has the previous key is converted to the new one.
						</p>
					{/if}
				{:else if question.issue === 'earlier'}
					<input
						type="password"
						autocomplete="off"
						class="input input-bordered w-full"
						placeholder="Passphrase of the storage"
						aria-label="Passphrase of the storage"
						bind:value={storageKey}
					/>
					{#if !keySaved && !keyKnown && storageKey.length >= MIN_SECURITY_KEY_LENGTH}
						<label class="flex cursor-pointer items-start gap-2 text-sm">
							<input type="checkbox" class="checkbox checkbox-sm" bind:checked={useAsSecurityKey} />
							<span>Make this passphrase my security key. The files stay as they are.</span>
						</label>
					{/if}
					<p class="text-xs opacity-60">
						One security key now takes the place of this passphrase. With another key, every file in
						the storage is converted.
					</p>
					{#if !keySaved}
						<button
							type="button"
							class="btn btn-sm"
							disabled={busy}
							onclick={() => (askKey = true)}
						>
							Use another security key…
						</button>
					{/if}
				{:else if question.issue === 'turned-off'}
					<p class="text-sm">
						If you did not turn encryption off, someone who can write to the storage may have.
						Nothing was uploaded.
					</p>
				{:else if question.issue === 'converting'}
					<p class="text-sm">
						Wait for the other device to finish. If it cannot, finish the conversion here.
					</p>
					<input
						type="password"
						autocomplete="off"
						class="input input-bordered w-full"
						placeholder="Previous key, if it was another one"
						aria-label="Previous key"
						bind:value={storageKey}
					/>
				{:else}
					<p class="text-sm">
						Check the connection first: a wrong folder looks the same. If this is the storage to
						use, this device forgets what it had synced with it and uploads its data again.
						{#if question.issue === 'unmarked'}
							The files there are kept.
						{/if}
					</p>
				{/if}

				{#if progress}<p class="text-sm opacity-70">{progress}</p>{/if}
				{#if error}<p class="text-error text-sm">{error}</p>{/if}

				<div class="modal-action flex-wrap">
					<button type="button" class="btn btn-ghost" disabled={busy} onclick={close}>Later</button>
					{#if busy}<span class="loading loading-spinner loading-sm self-center"></span>{/if}
					{#if question.issue === 'needs-key' || question.issue === 'wrong-key'}
						<button
							type="button"
							class="btn btn-primary"
							disabled={busy || !storageKey}
							onclick={() => enterKey(question)}
						>
							Continue
						</button>
					{:else if question.issue === 'earlier'}
						<button
							type="button"
							class="btn btn-primary"
							disabled={busy || !storageKey}
							onclick={() => takeOver(question)}
						>
							Continue
						</button>
					{:else if question.issue === 'turned-off'}
						<button
							type="button"
							class="btn btn-warning btn-outline"
							disabled={busy}
							onclick={() => run(() => acceptReadable(question.folder))}
						>
							Use it unencrypted
						</button>
						<button
							type="button"
							class="btn btn-primary"
							disabled={busy}
							onclick={() => encrypt(question)}
						>
							Encrypt it
						</button>
					{:else if question.issue === 'converting'}
						<button
							type="button"
							class="btn btn-warning"
							disabled={busy}
							onclick={() =>
								run(() => finishConversion(question.folder, storageKey || undefined, onProgress))
							}
						>
							Finish here
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-warning"
							disabled={busy}
							onclick={() => run(() => useStorage(question.folder, onProgress))}
						>
							Use this storage
						</button>
					{/if}
				</div>
			</div>
		</div>
	{/if}
{/if}
