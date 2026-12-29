<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { settings, SettingKeys, deviceSettings, DeviceSettingKeys } from '#lib/settings';
	import { USER_BOOK_FILENAME } from '#lib/constants';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import FolderApiNotice from '#lib/components/FolderApiNotice.svelte';
	import {
		loadPersistedHandle,
		persistHandle,
		hasPermission,
		requestReadPermission
	} from '#lib/utils/fsHandleStore';
	import {
		getReconciledManifest,
		putManifestEntries,
		deleteManifestEntries,
		type ImportedFileMeta
	} from '#lib/utils/importManifest';
	import { processWithConcurrencyLimit } from '#lib/utils/concurrency';
	import {
		parseSpecs,
		matchesAny,
		isInHiddenDirectory,
		collectFsFileHandles
	} from '#lib/utils/fsScan';
	import {
		readFile,
		writeFileObject,
		deleteFile as deleteOpfsFile,
		listFileTree
	} from '#lib/utils/opfslib';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import { buildDiffLines, type DiffLine } from '#lib/utils/diffText';
	import {
		classifyFile,
		countStatuses,
		filesToCopy,
		filesToDelete,
		findDeleted,
		hasLocalChanges,
		importCount,
		type FileStatus,
		type ImportMode,
		type ScanStats,
		type ScannedFile
	} from '#lib/utils/importScan';

	const STATUS_BADGES: Record<FileStatus, string> = {
		new: 'badge-success',
		modified: 'badge-warning',
		local: 'badge-info',
		conflict: 'badge-error',
		identical: 'badge-ghost',
		deleted: 'badge-error'
	};

	const HANDLE_KEY = 'importLedgerDirectoryHandle';
	const CONCURRENCY = 4;

	// ── State ─────────────────────────────────────────────────────────────────────
	type Phase = 'idle' | 'scanning' | 'copying' | 'done' | 'error';

	let dirHandle = $state<FileSystemDirectoryHandle | null>(null);
	let fallbackFiles = $state<File[] | null>(null);
	let hasDirectoryPicker = $state(false);
	let dirName = $state('');
	let fileSpec = $state('*.bean, *.toml');
	let phase = $state<Phase>('idle');
	let progress = $state({ done: 0, total: 0 });
	let scanProgress = $state({ done: 0, total: 0 });
	let statusMsg = $state('');
	let errorMsg = $state('');
	let logLines = $state<string[]>([]);
	let consoleEl = $state<HTMLDivElement | null>(null);
	let hourglassTick = $state(0);
	let scannedFiles = $state<ScannedFile[]>([]);
	let reloadPhase = $state<'idle' | 'reloading' | 'done' | 'error'>('idle');
	let reloadError = $state('');
	let scanStats = $state<ScanStats | null>(null);
	let importMode = $state<ImportMode>('modified');
	let autoReload = $state(true);
	let diffPath = $state<string | null>(null);
	let diffLines = $state<DiffLine[]>([]);
	let diffLoading = $state(false);
	let diffError = $state('');
	let diffContainerEl = $state<HTMLElement | null>(null);
	let scrollContainerEl = $state<HTMLDivElement | null>(null);
	let currentHunk = $state(0);

	// Index of the first line of each contiguous run of added/removed lines.
	let hunkStarts = $derived(
		diffLines.reduce<number[]>((acc, line, i) => {
			if (line.type !== 'context' && (i === 0 || diffLines[i - 1].type === 'context')) {
				acc.push(i);
			}
			return acc;
		}, [])
	);

	function scrollToHunk(index: number) {
		if (hunkStarts.length === 0 || !diffContainerEl) return;
		currentHunk = ((index % hunkStarts.length) + hunkStarts.length) % hunkStarts.length;
		const target = diffContainerEl.querySelector(`[data-idx="${hunkStarts[currentHunk]}"]`);
		target?.scrollIntoView({ block: 'center' });
	}

	let filesToImportCount = $derived(importCount(scannedFiles, importMode));
	let localChangeFiles = $derived(scannedFiles.filter(hasLocalChanges));
	// Of those, how many an import will replace or delete, and how many it will leave alone.
	let overwriteCount = $derived(
		[...filesToCopy(scannedFiles, importMode), ...filesToDelete(scannedFiles)].filter(
			hasLocalChanges
		).length
	);

	$effect(() => {
		let timer: ReturnType<typeof setInterval> | null = null;
		if (phase === 'copying') {
			timer = setInterval(() => hourglassTick++, 600);
		} else {
			hourglassTick = 0;
		}
		return () => {
			if (timer) clearInterval(timer);
		};
	});

	$effect(() => {
		if (logLines.length && consoleEl) {
			consoleEl.scrollTop = consoleEl.scrollHeight;
		}
	});

	$effect(() => {
		if (diffContainerEl && hunkStarts.length > 0) {
			scrollToHunk(0);
		}
	});

	// The progress indicators and Close button render below the Import button,
	// possibly outside the visible area — scroll them into view when an import
	// starts and again when the Close button appears.
	$effect(() => {
		const importActive = phase === 'copying' || phase === 'done';
		const closeShown =
			phase === 'done' && (autoReload ? reloadPhase === 'done' || reloadPhase === 'error' : true);
		if ((importActive || closeShown) && scrollContainerEl) {
			scrollContainerEl.scrollTo({ top: scrollContainerEl.scrollHeight, behavior: 'smooth' });
		}
	});

	onMount(async () => {
		hasDirectoryPicker = 'showDirectoryPicker' in window;
		dirName = (await deviceSettings.get<string>(DeviceSettingKeys.importBookDirectory)) ?? '';
		fileSpec = (await settings.get<string>(SettingKeys.importBookFileSpec)) ?? fileSpec;
		autoReload = (await deviceSettings.get<boolean>(DeviceSettingKeys.importAutoReload)) ?? true;
		if (hasDirectoryPicker) {
			storedHandle = await loadPersistedHandle(HANDLE_KEY);
			if (storedHandle && (await hasPermission(storedHandle, 'read'))) {
				dirHandle = storedHandle;
			}
		}
		handleChecked = true;
	});

	// A folder name is known (e.g. restored from a backup) but the browser holds no access to it.
	let handleChecked = $state(false);
	const handleMissing = $derived(handleChecked && !!dirName && !dirHandle && !fallbackFiles);

	// The folder picked on an earlier visit; access to it may need to be granted again.
	let storedHandle = $state.raw<FileSystemDirectoryHandle | null>(null);

	async function reconnect() {
		if (!storedHandle) return;
		errorMsg = '';
		if (await requestReadPermission(storedHandle)) {
			dirHandle = storedHandle;
		} else {
			errorMsg = 'Access was not granted. Try again or select the folder.';
		}
	}

	function handleFallbackInput(event: Event) {
		const input = event.target as HTMLInputElement;
		const files = input.files;
		if (!files || files.length === 0) return;
		const rootName = files[0].webkitRelativePath.split('/')[0];
		fallbackFiles = Array.from(files);
		dirHandle = null;
		dirName = rootName;
		deviceSettings.set(DeviceSettingKeys.importBookDirectory, dirName);
		phase = 'idle';
		statusMsg = '';
		errorMsg = '';
		logLines = [];
	}

	async function pickDirectory() {
		try {
			const handle = await (
				window as unknown as {
					showDirectoryPicker: (opts: { mode: 'read' }) => Promise<FileSystemDirectoryHandle>;
				}
			).showDirectoryPicker({ mode: 'read' });
			dirHandle = handle;
			dirName = handle.name;
			await deviceSettings.set(DeviceSettingKeys.importBookDirectory, dirName);
			await persistHandle(HANDLE_KEY, handle);
			phase = 'idle';
			statusMsg = '';
			errorMsg = '';
			logLines = [];
		} catch (e) {
			const err = e as { name?: string; message?: string };
			if (err?.name !== 'AbortError') {
				errorMsg = err?.message ?? String(e);
			}
		}
	}

	// ── Scan & compare (times first, contents where times cannot tell) ────────────
	async function scanAndCompare() {
		if (!dirHandle && !fallbackFiles) return;

		phase = 'scanning';
		errorMsg = '';
		scanStats = null;
		scannedFiles = [];
		scanProgress = { done: 0, total: 0 };

		try {
			const patterns = parseSpecs(fileSpec);
			if (patterns.length === 0) throw new Error('No valid file specs provided.');

			const tree = await listFileTree();
			const opfsFiles = new Map(tree.filter((e) => e.kind === 'file').map((e) => [e.path, e]));
			const manifest = await getReconciledManifest(opfsFiles.keys());
			const seen = new Set<string>();
			const result: ScannedFile[] = [];
			// Files found to match on both sides after a change; recorded as imported.
			const matched: ImportedFileMeta[] = [];

			const compare = async (path: string, file: File): Promise<ScannedFile> => {
				const { status, record } = await classifyFile(
					file,
					manifest.get(path),
					opfsFiles.get(path),
					async () => [await file.text(), (await readFile(path)) ?? '']
				);
				if (record) {
					matched.push({
						path,
						size: file.size,
						lastModified: file.lastModified,
						importedAt: Date.now()
					});
				}
				return {
					path,
					size: file.size,
					lastModified: file.lastModified,
					getFile: () => Promise.resolve(file),
					status
				};
			};

			if (dirHandle) {
				// Pipeline: fire getFile() for each file as it is discovered during
				// traversal so metadata reads overlap with ongoing directory scanning.
				const metadataPromises: Promise<void>[] = [];

				await collectFsFileHandles(dirHandle, '', patterns, (path, handle) => {
					const idx = result.length;
					result.push(null!); // placeholder filled by the promise below
					scanProgress.total++;

					metadataPromises.push(
						handle.getFile().then(async (file) => {
							result[idx] = await compare(path, file);
							seen.add(path);
							scanProgress.done++;
						})
					);
				});

				await Promise.all(metadataPromises);
			} else if (fallbackFiles) {
				// Fallback: metadata already on the File objects.
				for (const f of fallbackFiles) {
					const parts = f.webkitRelativePath.split('/');
					const path = parts.slice(1).join('/');
					if (!path || isInHiddenDirectory(path)) continue;
					if (!matchesAny(parts[parts.length - 1], patterns)) continue;
					result.push(await compare(path, f));
					seen.add(path);
				}
				scanProgress = { done: result.length, total: result.length };
			}

			// Detect deletions: manifest entries that no longer exist in source
			result.push(...findDeleted(manifest, seen, opfsFiles));

			await putManifestEntries(matched);

			scannedFiles = result;
			scanStats = countStatuses(result);
			phase = 'idle';
		} catch (e) {
			const err = e as { message?: string };
			errorMsg = err?.message ?? String(e);
			phase = 'error';
		}
	}

	// ── Diff (local OPFS vs incoming source file) ─────────────────────────────────
	async function toggleDiff(entry: ScannedFile) {
		if (diffPath === entry.path) {
			diffPath = null;
			return;
		}
		diffPath = entry.path;
		diffLoading = true;
		diffError = '';
		diffLines = [];
		currentHunk = 0;
		try {
			const [localContent, sourceContent] = await Promise.all([
				readFile(entry.path),
				entry.getFile ? entry.getFile().then((f) => f.text()) : Promise.resolve('')
			]);
			diffLines = buildDiffLines(localContent ?? '', sourceContent ?? '');
		} catch (e) {
			const err = e as { message?: string };
			diffError = err?.message ?? String(e);
		} finally {
			diffLoading = false;
		}
	}

	// ── Reload ledger ─────────────────────────────────────────────────────────────
	async function reloadLedger() {
		reloadPhase = 'reloading';
		reloadError = '';
		try {
			await reloadLedgerFromOpfs();
			reloadPhase = 'done';
		} catch (e) {
			const err = e as { message?: string };
			reloadError = err?.message ?? String(e);
			reloadPhase = 'error';
		}
	}

	// ── Sync (copy new/modified, remove deleted) ──────────────────────────────────
	async function syncToOpfs() {
		if (scannedFiles.length === 0) return;

		phase = 'copying';
		errorMsg = '';
		progress = { done: 0, total: 0 };
		statusMsg = '';
		logLines = [];

		try {
			const toCopy = filesToCopy(scannedFiles, importMode);
			const toDelete = filesToDelete(scannedFiles);

			progress.total = toCopy.length + toDelete.length;

			if (progress.total === 0) {
				statusMsg = 'Nothing to sync — everything is up to date.';
				phase = 'done';
				return;
			}

			statusMsg = `Syncing ${progress.total} file(s)…`;

			const manifestEntries: ImportedFileMeta[] = [];

			await processWithConcurrencyLimit(toCopy, CONCURRENCY, async (entry) => {
				if (!entry.getFile) return;
				const file = await entry.getFile();
				await writeFileObject(entry.path, file);
				manifestEntries.push({
					path: entry.path,
					size: file.size,
					lastModified: file.lastModified,
					importedAt: Date.now()
				} satisfies ImportedFileMeta);
				logLines = [...logLines, `${entry.status}: ${entry.path}`];
				progress.done++;
				statusMsg = `Synced ${progress.done} / ${progress.total}`;
			});

			await putManifestEntries(manifestEntries);

			const deletedPaths: string[] = [];

			await processWithConcurrencyLimit(toDelete, CONCURRENCY, async (entry) => {
				await deleteOpfsFile(entry.path);
				deletedPaths.push(entry.path);
				logLines = [...logLines, `deleted: ${entry.path}`];
				progress.done++;
				statusMsg = `Synced ${progress.done} / ${progress.total}`;
			});

			await deleteManifestEntries(deletedPaths);

			phase = 'done';
			statusMsg = `Done — ${progress.done} of ${progress.total} file(s) synced.`;
			logLines = [...logLines, statusMsg];

			// Without a linked book the ledger entry point is the working set,
			// which this sync did not change — reloading would only parse and
			// cache a book-less ledger, and the cache key does not include the
			// book filename, so it could be served stale once a book is linked.
			if (autoReload && (await settings.get<string>(USER_BOOK_FILENAME))) {
				await reloadLedger();
			}
		} catch (e) {
			const err = e as { message?: string };
			errorMsg = err?.message ?? String(e);
			phase = 'error';
		}
	}

	async function toggleAutoReload() {
		autoReload = !autoReload;
		await deviceSettings.set(DeviceSettingKeys.importAutoReload, autoReload);
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar title="Import Ledger to OPFS">
		{#snippet actions()}
			<HelpButton topic="ledger-import" />
		{/snippet}
	</Toolbar>

	<div
		bind:this={scrollContainerEl}
		class="mx-auto flex w-full max-w-2xl flex-1 touch-pan-y flex-col gap-4 overflow-y-auto p-4"
	>
		<!-- Folder access API in use; known only after mount -->
		{#if handleChecked}
			<FolderApiNotice
				supported={hasDirectoryPicker}
				fallbackText="Using file upload instead: select the folder again on each visit. Your browser may call this an upload, but the files stay on this device. It may count every file in the folder; only those matching File Spec are imported."
			/>
		{/if}

		<!-- Directory picker -->
		<section class="flex flex-col gap-2">
			<label for="directoryPicker" class="label font-semibold">
				Source Directory{#if handleMissing}<span class="text-error">(required)</span>{/if}
			</label>
			<div class="flex items-center gap-2">
				<span
					class="font-mono text-sm bg-base-200 rounded px-3 py-2 flex-1 truncate {dirName
						? ''
						: 'text-base-content/40'} {handleMissing ? 'outline outline-error' : ''}"
				>
					{dirName ? dirName + '/' : 'Not selected'}
				</span>
				{#if storedHandle && !dirHandle}
					<button class="btn btn-warning" onclick={reconnect}>Reconnect</button>
				{/if}
				{#if hasDirectoryPicker}
					<button id="directoryPicker" class="btn btn-primary gap-2" onclick={pickDirectory}>
						<FolderOpenIcon class="h-5 w-5" />
						{dirName ? 'Change' : 'Select Directory'}
					</button>
				{:else}
					<label id="directoryPicker" class="btn btn-primary cursor-pointer gap-2">
						<FolderOpenIcon class="h-5 w-5" />
						{dirName ? 'Change' : 'Select Directory'}
						<input
							type="file"
							class="hidden"
							{...{ webkitdirectory: true }}
							onchange={handleFallbackInput}
						/>
					</label>
				{/if}
			</div>
		</section>

		<!-- File spec -->
		<section class="flex flex-col gap-2">
			<label class="label font-semibold" for="filespec">File Spec</label>
			<input
				id="filespec"
				type="text"
				class="input input-bordered w-full font-mono"
				placeholder="*.bean, *.toml"
				bind:value={fileSpec}
				onchange={async () => {
					await settings.set(SettingKeys.importBookFileSpec, fileSpec);
				}}
			/>
			<p class="text-base-content/50 text-xs">
				Comma-separated glob patterns. Matched files are copied recursively, preserving directory
				structure.
			</p>
		</section>

		{#if dirHandle || fallbackFiles}
			<center>
				<button
					class="btn btn-warning gap-2"
					disabled={phase === 'scanning' || phase === 'copying'}
					onclick={scanAndCompare}
				>
					<RefreshCcwIcon class="w-4 h-4 {phase === 'scanning' ? 'animate-spin' : ''}" />
					Scan
				</button>
			</center>
		{/if}

		<!-- Scan progress -->
		{#if phase === 'scanning'}
			<div class="text-base-content/70 flex items-center gap-2 text-sm">
				<span class="loading loading-spinner loading-sm"></span>
				Scanning
				{#if scanProgress.total > 0}
					({scanProgress.done} / {scanProgress.total})
				{/if}
			</div>
		{/if}

		<!-- Scan results -->
		{#if scanStats !== null}
			{const preview = $derived(
				importMode === 'modified'
					? scannedFiles.filter((f) => f.status !== 'identical')
					: scannedFiles
			)}
			<section class="flex flex-col gap-3">
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-base-content/70 text-sm font-semibold">Scan results:</span>
					<span class="badge badge-success">{scanStats.new} new</span>
					<span class="badge badge-warning">{scanStats.modified} modified</span>
					{#if scanStats.local > 0}
						<span class="badge badge-info">{scanStats.local} local</span>
					{/if}
					{#if scanStats.conflict > 0}
						<span class="badge badge-error">{scanStats.conflict} conflict</span>
					{/if}
					<span class="badge badge-ghost">{scanStats.identical} identical</span>
					{#if scanStats.deleted > 0}
						<span class="badge badge-error">{scanStats.deleted} deleted</span>
					{/if}
				</div>

				<!-- Import mode -->
				<div class="flex flex-wrap gap-6">
					<label class="flex cursor-pointer items-center gap-2">
						<input
							type="radio"
							class="radio radio-sm"
							name="importMode"
							value="modified"
							bind:group={importMode}
						/>
						<span class="text-sm">Sync new, modified &amp; deleted</span>
					</label>
					<label class="flex cursor-pointer items-center gap-2">
						<input
							type="radio"
							class="radio radio-sm"
							name="importMode"
							value="all"
							bind:group={importMode}
						/>
						<span class="text-sm">Re-copy all</span>
					</label>
				</div>

				{#if localChangeFiles.length > 0}
					<p class="text-base-content/70 text-xs">
						<strong>local</strong> files have changes only in Cashier (for example from peer sync);
						<strong>conflict</strong> files differ and may have changes on both sides. They are kept
						unless you tick <strong>overwrite</strong>. Check the diff first.
					</p>
					{#if overwriteCount > 0}
						<div class="alert alert-warning text-sm">
							<span>
								Import will replace or delete {overwriteCount} file(s) that differ in Cashier.
							</span>
						</div>
					{/if}
				{/if}

				<!-- File preview list -->
				{#if scannedFiles.length > 0}
					{#if preview.length > 0}
						<div
							class="border-base-300 overflow-y-auto rounded border font-mono text-xs"
							style="max-height: 8rem;"
						>
							{#each preview as file}
								<div class="hover:bg-base-200 flex items-center gap-2 px-2 py-0.5">
									<span class="badge badge-xs shrink-0 {STATUS_BADGES[file.status]}">
										{file.status}
									</span>
									<span class="flex-1 truncate">
										{file.path}{#if file.sourceMissing && file.status === 'conflict'}
											(not in source)
										{/if}
									</span>
									{#if hasLocalChanges(file) && (importMode === 'modified' || file.sourceMissing)}
										<label class="flex shrink-0 cursor-pointer items-center gap-1">
											<input
												type="checkbox"
												class="checkbox checkbox-xs"
												bind:checked={file.overwrite}
											/>
											{file.sourceMissing ? 'delete' : 'overwrite'}
										</label>
									{/if}
									{#if file.status !== 'identical'}
										<button
											class="link link-hover text-primary shrink-0"
											onclick={() => toggleDiff(file)}
										>
											{diffPath === file.path ? 'hide diff' : 'diff'}
										</button>
									{/if}
								</div>
							{/each}
						</div>
					{/if}

					<!-- Diff panel -->
					{#if diffPath}
						<div class="border-base-300 rounded border">
							<div
								class="bg-base-200 flex items-center justify-between gap-2 px-2 py-1 font-mono text-xs"
							>
								<span class="flex-1 truncate">{diffPath}</span>
								{#if hunkStarts.length > 0}
									<span class="text-base-content/50 shrink-0">
										{currentHunk + 1} / {hunkStarts.length}
									</span>
									<button
										class="btn btn-xs btn-ghost btn-square shrink-0"
										aria-label="Previous change"
										onclick={() => scrollToHunk(currentHunk - 1)}
									>
										<ChevronUpIcon class="h-4 w-4" />
									</button>
									<button
										class="btn btn-xs btn-ghost btn-square shrink-0"
										aria-label="Next change"
										onclick={() => scrollToHunk(currentHunk + 1)}
									>
										<ChevronDownIcon class="h-4 w-4" />
									</button>
								{/if}
								<button class="link link-hover shrink-0" onclick={() => (diffPath = null)}>
									close
								</button>
							</div>
							{#if diffLoading}
								<div class="text-base-content/70 flex items-center gap-2 p-2 text-sm">
									<span class="loading loading-spinner loading-xs"></span>
									Loading diff…
								</div>
							{:else if diffError}
								<div class="alert alert-error m-2 text-xs">{diffError}</div>
							{:else if diffLines.every((l) => l.type === 'context')}
								<p class="text-success p-2 text-sm">Files are identical.</p>
							{:else}
								<pre
									bind:this={diffContainerEl}
									class="bg-base-200 max-h-64 overflow-x-auto overflow-y-auto p-2 font-mono text-xs leading-5 select-text"
								>{#each diffLines as line, i}{#if line.type === 'removed'}<span
												data-idx={i}
												class="block bg-error/20 text-error-content whitespace-pre"
												>- {line.content}</span
											>{:else if line.type === 'added'}<span
												data-idx={i}
												class="block bg-success/20 text-success-content whitespace-pre"
												>+ {line.content}</span
											>{:else}<span
												data-idx={i}
												class="block text-base-content/50 whitespace-pre">  {line.content}</span
											>{/if}{/each}</pre>
							{/if}
						</div>
					{/if}
				{/if}
			</section>
		{/if}

		<hr class="mx-4 my-6" />

		<!-- Auto-reload toggle -->
		<div class="flex justify-end">
			<label class="flex cursor-pointer items-center gap-2 text-sm">
				Auto-reload
				<input
					type="checkbox"
					class="toggle toggle-sm toggle-primary bg-transparent bg-none"
					checked={autoReload}
					onchange={toggleAutoReload}
				/>
			</label>
		</div>

		<!-- Import button -->
		<center class="py-4">
			<button
				class="btn btn-accent text-secondary"
				disabled={phase === 'copying' || phase === 'scanning' || filesToImportCount === 0}
				onclick={syncToOpfs}
			>
				Import
				{#if scanStats !== null && filesToImportCount > 0}
					<span class="badge badge-sm">{filesToImportCount}</span>
				{/if}
			</button>
			{#if phase === 'copying'}
				<div class="mt-3 text-2xl" aria-label="Working…">
					{hourglassTick % 2 === 0 ? '⏳' : '⌛'}
				</div>
			{/if}
		</center>

		<!-- Progress -->
		{#if phase === 'copying' && progress.total > 0}
			<progress
				class="progress progress-primary w-full"
				value={progress.done}
				max={progress.total}
			></progress>
		{/if}

		<!-- Console log -->
		{#if logLines.length > 0}
			<div
				bind:this={consoleEl}
				class="bg-neutral text-neutral-content overflow-y-auto rounded p-2 font-mono text-xs"
				style="height: 7.5rem; min-height: 7.5rem;"
			>
				{#each logLines as line}
					<div>{line}</div>
				{/each}
			</div>
		{/if}

		{#if phase === 'done' && statusMsg}
			<div class="alert alert-success text-sm">
				<span>{statusMsg}</span>
			</div>
		{/if}

		{#if phase === 'done' && (reloadPhase !== 'idle' || !autoReload)}
			<center class="py-4">
				{#if !autoReload}
					<button
						class="btn btn-outline"
						disabled={reloadPhase === 'reloading'}
						onclick={reloadLedger}
					>
						{#if reloadPhase === 'reloading'}
							<span class="loading loading-spinner loading-sm"></span>
							Reloading…
						{:else}
							<RefreshCcwIcon class="h-4 w-4" />
							Reload Ledger
						{/if}
					</button>
				{:else if reloadPhase === 'reloading'}
					<span class="loading loading-spinner loading-sm"></span>
					Reloading ledger…
				{/if}
				{#if reloadPhase === 'done'}
					<p class="text-success mt-2 text-xs">Ledger reloaded.</p>
				{/if}
				{#if reloadError}
					<p class="text-error mt-2 text-xs">{reloadError}</p>
				{/if}
			</center>
		{/if}

		{#if
			phase === 'done' && (autoReload ? reloadPhase === 'done' || reloadPhase === 'error' : true)
		}
			<center class="py-4">
				<button class="btn btn-outline" onclick={() => history.back()}>Close</button>
			</center>
		{/if}

		{#if (phase === 'error' || errorMsg) && errorMsg}
			<div class="alert alert-error text-sm">
				<span>{errorMsg}</span>
			</div>
		{/if}
	</div>
</main>
