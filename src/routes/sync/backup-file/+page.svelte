<script lang="ts">
	import Toolbar from '#lib/components/Toolbar.svelte';
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import * as BackupService from '#lib/services/backup';
	import { SECTION_LABELS } from '#lib/services/restoreReport';
	import { MIN_BACKUP_PASSPHRASE_LENGTH, checkPassphrase } from '#lib/services/backup/secrets';
	import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
	import Notifier from '#lib/utils/notifier';
	import FileDownIcon from '@lucide/svelte/icons/file-down';
	import Share2Icon from '@lucide/svelte/icons/share-2';

	/** What can be chosen for a backup besides the credentials, which have a switch of their own. */
	const PLAIN_SECTIONS = ['settings', 'workingSet', 'scx', 'device'] as const;

	// Backup options
	let selected = $state<(typeof PLAIN_SECTIONS)[number][]>([...PLAIN_SECTIONS]);
	let includeCredentials = $state(false);
	const nothingToBackUp = $derived(selected.length === 0 && !includeCredentials);
	let encryptChosen = $state(true);
	/** A file with credentials is always encrypted. */
	const encrypt = $derived(encryptChosen || includeCredentials);
	let lock = $state<BackupService.FileLock>('securityKey');
	let passphrase = $state('');
	let passphraseAgain = $state('');
	let showPassphrase = $state(false);
	let busy = $state(false);
	const openedAt = new Date();
	const filename = $derived(BackupService.getBackupFilename(encrypt, openedAt));
	/** What waits for the security key, and why it is asked for. */
	let awaitingKey = $state<{ purpose: string; run: (key: string) => void } | null>(null);

	type BackupTask = (options: BackupService.BackupOptions) => Promise<void>;

	/**
	 * Runs `task` with the options chosen. The security key is asked for each time the file holds
	 * credentials. Otherwise the saved one encrypts without asking, and it is asked for (or set)
	 * only when there is none.
	 */
	async function guarded(task: BackupTask) {
		const sections: BackupService.BackupOptions['sections'] = [...selected];
		const credentials = includeCredentials;
		const chosen = encrypt ? lock : undefined;
		if (chosen === 'passphrase' && !checkChosenPassphrase()) return;
		const own = passphrase;
		const run = (key: string | undefined) => {
			const encryption =
				chosen === 'securityKey'
					? { lock: chosen, passphrase: key! }
					: chosen && { lock: chosen, passphrase: own };
			void task({ sections, credentials, encryption });
		};

		let saved: string | undefined;
		if (!credentials) {
			if (chosen !== 'securityKey') return run(undefined);
			saved = (await deviceSettings.get<string>(DeviceSettingKeys.securityKey)) ?? undefined;
			if (saved) return run(saved);
		}
		awaitingKey = {
			purpose: credentials ? 'export your credentials' : 'encrypt this file',
			run
		};
	}

	function onKeyEntered(key: string | undefined) {
		const waiting = awaitingKey;
		awaitingKey = null;
		if (key) waiting?.run(key);
	}

	Notifier.init();

	/** Whether the passphrase chosen for the file is usable; says why when it is not. */
	function checkChosenPassphrase(): boolean {
		if (passphrase !== passphraseAgain) {
			Notifier.error('The two passphrases are different');
			return false;
		}
		try {
			checkPassphrase(passphrase);
		} catch (e) {
			Notifier.error((e as Error).message);
			return false;
		}
		return true;
	}

	/** The name for a file made now with these options. */
	const nameFor = (options: BackupService.BackupOptions) =>
		BackupService.getBackupFilename(!!options.encryption, openedAt);

	async function backUp(options: BackupService.BackupOptions) {
		busy = true;
		try {
			await BackupService.createBackupFile(nameFor(options), options);
		} catch (e) {
			Notifier.error(`Backup failed: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	async function share(options: BackupService.BackupOptions) {
		if (!navigator.share) {
			Notifier.error('Web Share API not supported.');
			return;
		}
		busy = true;
		try {
			const { content, bytes, encrypted } = await BackupService.encodeBackup(options);
			const name = nameFor(options);
			const saved = new File([bytes], name, {
				type: encrypted ? 'application/octet-stream' : 'application/gzip'
			});
			if (navigator.canShare?.({ files: [saved] })) {
				await navigator.share({ title: 'Cashier Backup', files: [saved] });
			} else if (encrypted) {
				// The text is not encrypted, so it is no substitute.
				Notifier.error('This browser cannot share an encrypted file. Use Backup to download it.');
			} else {
				// Not every browser can share a gzip file: plain JSON then.
				const json = new File([content], name.replace(/\.gz$/, ''), { type: 'application/json' });
				if (navigator.canShare?.({ files: [json] })) {
					await navigator.share({ title: 'Cashier Backup', files: [json] });
				} else {
					await navigator.share({ title: 'Cashier Backup', text: content });
				}
			}
		} catch (e) {
			if ((e as Error).name !== 'AbortError') {
				Notifier.error(`Backup failed: ${e instanceof Error ? e.message : e}`);
			}
		} finally {
			busy = false;
		}
	}

	function generatePassphrase() {
		// 24 characters from a 32-character alphabet: 120 bits.
		const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789_';
		const bytes = crypto.getRandomValues(new Uint8Array(24));
		const text = Array.from(bytes, (b) => alphabet[b % 32]).join('');
		passphrase = passphraseAgain = text;
		showPassphrase = true;
	}
</script>

<main>
	<Toolbar title="Backup">
		{#snippet actions()}
			<HelpButton topic="backup" />
		{/snippet}
	</Toolbar>
	<div class="mx-auto max-w-2xl">
		<section class="p-1">
			<h3 class="text-3xl font-semibold">Create Backup</h3>

			<p>Choose what to back up:</p>
			<ul class="mx-2 mt-1 space-y-1">
				{#each PLAIN_SECTIONS as section (section)}
					<li>
						<label class="flex cursor-pointer items-start gap-2">
							<input
								type="checkbox"
								class="checkbox checkbox-sm mt-1"
								value={section}
								bind:group={selected}
							/>
							<span>
								{SECTION_LABELS[section].title}
								{#if SECTION_LABELS[section].hint}
									<span class="block text-xs opacity-60">{SECTION_LABELS[section].hint}</span>
								{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="mx-2 mt-4 space-y-3">
				<label class="flex cursor-pointer items-start gap-2">
					<input
						type="checkbox"
						class="toggle toggle-primary mt-0.5 bg-transparent bg-none"
						bind:checked={includeCredentials}
					/>
					<span>
						{SECTION_LABELS.credentials.title}
						<span class="block text-xs opacity-60">
							{SECTION_LABELS.credentials.hint}; needs encryption
						</span>
					</span>
				</label>

				<label class="flex cursor-pointer items-start gap-2">
					<input
						type="checkbox"
						class="toggle toggle-primary mt-0.5 bg-transparent bg-none"
						checked={encrypt}
						disabled={includeCredentials}
						onchange={(e) => (encryptChosen = e.currentTarget.checked)}
					/>
					<span>
						Encrypt the file
						{#if includeCredentials}
							<span class="block text-xs opacity-60">required for credentials</span>
						{/if}
					</span>
				</label>

				{#if encrypt}
					<fieldset class="ml-4 space-y-1" aria-label="What locks the file">
						<label class="flex cursor-pointer items-center gap-2">
							<input type="radio" class="radio radio-sm" value="securityKey" bind:group={lock} />
							<span>With my security key</span>
						</label>
						<label class="flex cursor-pointer items-center gap-2">
							<input type="radio" class="radio radio-sm" value="passphrase" bind:group={lock} />
							<span>With another passphrase</span>
						</label>
					</fieldset>
				{/if}

				{#if encrypt && lock === 'passphrase'}
					<div class="ml-4 space-y-2">
						<input
							type={showPassphrase ? 'text' : 'password'}
							class="input input-bordered w-full font-mono"
							placeholder="Passphrase for this file ({MIN_BACKUP_PASSPHRASE_LENGTH}+ characters)"
							autocomplete="off"
							bind:value={passphrase}
						/>
						<input
							type={showPassphrase ? 'text' : 'password'}
							class="input input-bordered w-full font-mono"
							placeholder="Passphrase again"
							autocomplete="off"
							bind:value={passphraseAgain}
						/>
						<div class="flex flex-wrap items-center gap-2">
							<button type="button" class="btn btn-sm" onclick={generatePassphrase}>
								Generate a random one
							</button>
							<label class="flex cursor-pointer items-center gap-2 text-sm">
								<input type="checkbox" class="checkbox checkbox-xs" bind:checked={showPassphrase} />
								Show
							</label>
						</div>
						<p class="text-xs opacity-60">
							Use a long random passphrase and keep it in your password manager. Without it nothing
							in the file can be recovered.
						</p>
					</div>
				{/if}
			</div>

			<div class="mx-2 mt-4">
				<label for="backup-filename">into</label>
				<input
					id="backup-filename"
					type="text"
					class="input input-bordered mt-1 w-full text-sm"
					value={filename}
					readonly
				/>
			</div>

			<center class="pt-4">
				<button
					type="button"
					class="btn btn-primary rounded"
					disabled={busy || nothingToBackUp}
					onclick={() => guarded(backUp)}
				>
					<FileDownIcon />
					<span>Backup</span>
				</button>
				<button
					type="button"
					class="btn btn-primary rounded"
					disabled={busy || nothingToBackUp}
					onclick={() => guarded(share)}
				>
					<Share2Icon />
					<span>Share</span>
				</button>
			</center>
		</section>
		<p class="mt-8 p-1 text-sm">
			To open a backup file and restore from it, go to <a href="/sync/restore" class="link">
				Restore
			</a>.
		</p>
	</div>
</main>

{#if awaitingKey}
	<SecurityKeyDialog purpose={awaitingKey.purpose} onclose={onKeyEntered} />
{/if}
