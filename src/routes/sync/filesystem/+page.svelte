<!--
* Browses a directory on the current device, such as a Git repository holding
* the ledger. Meant to grow into syncing it with OPFS. This requires the File
* System Access API, provided by Chromium-based browsers.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import FileIcon from '@lucide/svelte/icons/file';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import XIcon from '@lucide/svelte/icons/x';
	import Notifier from '#lib/utils/notifier';
	import Fab from '#lib/components/FAB.svelte';
	import FolderApiNotice from '#lib/components/FolderApiNotice.svelte';
	import {
		loadPersistedHandle,
		persistHandle,
		hasPermission,
		requestReadPermission
	} from '#lib/utils/fsHandleStore';

	Notifier.init();

	const HANDLE_KEY = 'fsSyncDirectoryHandle';

	interface EntryInfo {
		name: string;
		kind: 'file' | 'directory';
		path: string; // relative path from dirHandle root, e.g. "subdir/file.beancount"
		depth: number; // nesting level for indentation
		size?: number;
		lastModified?: number;
		expanded?: boolean;
	}

	let dirHandle = $state<FileSystemDirectoryHandle | null>(null);
	let dirName = $state('');
	let entries = $state<EntryInfo[]>([]);
	let isLoading = $state(false);
	let selectedEntry = $state<EntryInfo | null>(null);
	let preview = $state('');
	let isPreviewLoading = $state(false);
	let fileMeta = $state<Record<string, string>>({});
	let showPreviewPanel = $state(false);
	// undefined until checked on mount
	let hasDirectoryPicker = $state<boolean>();
	// The folder picked on an earlier visit; access to it may need to be granted again.
	let storedHandle = $state.raw<FileSystemDirectoryHandle | null>(null);

	onMount(async () => {
		hasDirectoryPicker = 'showDirectoryPicker' in window;
		if (!hasDirectoryPicker) return;
		storedHandle = await loadPersistedHandle(HANDLE_KEY);
		if (storedHandle && (await hasPermission(storedHandle, 'read'))) {
			await openDirectory(storedHandle);
		}
	});

	async function openDirectory(handle: FileSystemDirectoryHandle) {
		dirHandle = handle;
		dirName = handle.name;
		await loadEntries();
	}

	async function reconnect() {
		if (!storedHandle) return;
		if (await requestReadPermission(storedHandle)) {
			await openDirectory(storedHandle);
		} else {
			Notifier.error('Access was not granted. Try again or open the directory.');
		}
	}

	async function pickDirectory() {
		try {
			dirHandle = await (
				window as unknown as {
					showDirectoryPicker: (opts: { mode: 'read' }) => Promise<FileSystemDirectoryHandle>;
				}
			).showDirectoryPicker({ mode: 'read' });
			dirName = dirHandle!.name;
			await persistHandle(HANDLE_KEY, dirHandle!);
			await loadEntries();
		} catch (error: any) {
			if (error.name !== 'AbortError') {
				console.error('Error picking directory:', error);
				Notifier.error(error.message || 'Failed to open directory');
			}
		}
	}

	async function loadEntries() {
		if (!dirHandle) return;

		isLoading = true;
		selectedEntry = null;
		preview = '';
		fileMeta = {};
		showPreviewPanel = false;

		try {
			const list: EntryInfo[] = [];

			for await (const [name, handle] of (dirHandle as any).entries()) {
				const info: EntryInfo = { name, kind: handle.kind, path: name, depth: 0 };

				if (handle.kind === 'file') {
					try {
						const file = await (handle as FileSystemFileHandle).getFile();
						info.size = file.size;
						info.lastModified = file.lastModified;
					} catch {
						// metadata unavailable
					}
				}

				list.push(info);
			}

			// Sort: directories first, then files, alphabetically
			entries = list.sort((a, b) => {
				if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
				return a.name.localeCompare(b.name);
			});
		} catch (error: any) {
			console.error('Error loading entries:', error);
			Notifier.error(error.message || 'Failed to read directory');
		} finally {
			isLoading = false;
		}
	}

	async function getDirHandleAtPath(relPath: string): Promise<FileSystemDirectoryHandle> {
		const parts = relPath.split('/');
		let current = dirHandle!;
		for (const part of parts) {
			current = await current.getDirectoryHandle(part);
		}
		return current;
	}

	async function getFileHandleAtPath(relPath: string): Promise<FileSystemFileHandle> {
		const parts = relPath.split('/');
		let current = dirHandle!;
		for (let i = 0; i < parts.length - 1; i++) {
			current = await current.getDirectoryHandle(parts[i]);
		}
		return current.getFileHandle(parts[parts.length - 1]);
	}

	async function toggleDirectory(entry: EntryInfo) {
		if (entry.expanded) {
			// Collapse: remove all descendants whose path starts with this dir's path
			const prefix = entry.path + '/';
			entries = entries
				.map((e) => (e.path === entry.path ? { ...e, expanded: false } : e))
				.filter((e) => !e.path.startsWith(prefix));
		} else {
			// Expand: load children and insert after the directory row
			const idx = entries.findIndex((e) => e.path === entry.path);
			if (idx === -1) return;

			try {
				const subDir = await getDirHandleAtPath(entry.path);
				const children: EntryInfo[] = [];

				for await (const [name, handle] of (subDir as any).entries()) {
					const info: EntryInfo = {
						name,
						kind: handle.kind,
						path: `${entry.path}/${name}`,
						depth: entry.depth + 1
					};
					if (handle.kind === 'file') {
						try {
							const file = await (handle as FileSystemFileHandle).getFile();
							info.size = file.size;
							info.lastModified = file.lastModified;
						} catch {
							// metadata unavailable
						}
					}
					children.push(info);
				}

				children.sort((a, b) => {
					if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
					return a.name.localeCompare(b.name);
				});

				const newEntries = [...entries];
				newEntries[idx] = { ...newEntries[idx], expanded: true };
				newEntries.splice(idx + 1, 0, ...children);
				entries = newEntries;
			} catch (error: any) {
				console.error('Error reading directory:', error);
				Notifier.error(error.message || 'Failed to read directory');
			}
		}
	}

	function formatSize(bytes: number | undefined = undefined): string {
		if (bytes === undefined) return '--';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function formatDate(ms: number | undefined = undefined): string {
		if (!ms) return '--';
		return new Date(ms).toLocaleString();
	}

	function isTextFile(name: string): boolean {
		const textExtensions = [
			'.beancount',
			'.bean',
			'.ledger',
			'.journal',
			'.txt',
			'.md',
			'.csv',
			'.json',
			'.xml',
			'.html',
			'.css',
			'.js',
			'.ts',
			'.svelte',
			'.yaml',
			'.yml',
			'.toml',
			'.ini',
			'.cfg',
			'.conf',
			'.log',
			'.sh',
			'.bat',
			'.py',
			'.rs',
			'.go',
			'.java',
			'.c',
			'.cpp',
			'.h',
			'.ledger',
			'.journal',
			'.dat',
			'.env',
			'.gitignore',
			'.editorconfig'
		];
		const lower = name.toLowerCase();
		return textExtensions.some((ext) => lower.endsWith(ext)) || !lower.includes('.');
	}

	async function onEntryClick(entry: EntryInfo) {
		if (entry.kind === 'directory') {
			await toggleDirectory(entry);
			return;
		}
		if (!dirHandle) return;

		selectedEntry = entry;
		isPreviewLoading = true;
		preview = '';
		fileMeta = {};
		showPreviewPanel = true;

		try {
			const fileHandle = await getFileHandleAtPath(entry.path);
			const file = await fileHandle.getFile();

			// Collect metadata
			const meta: Record<string, string> = {};
			meta['Name'] = file.name;
			meta['Path'] = entry.path;
			meta['Size'] = formatSize(file.size);
			meta['Type'] = file.type || '(unknown)';
			meta['Last Modified'] = formatDate(file.lastModified);
			fileMeta = meta;

			// Preview text content
			if (isTextFile(file.name)) {
				const text = await file.text();
				const lines = text.split('\n');
				const first20 = lines.slice(0, 20).join('\n');
				preview = first20;
				if (lines.length > 20) {
					preview += `\n... (${lines.length - 20} more lines)`;
				}
			} else {
				preview = '(binary file -- no text preview)';
			}
		} catch (error: any) {
			console.error('Error reading file:', error);
			Notifier.error(error.message || 'Failed to read file');
			preview = `Error: ${error.message || 'Failed to read file'}`;
		} finally {
			isPreviewLoading = false;
		}
	}

	function onFab() {
		history.back();
	}
</script>

<main>
	<Toolbar title="Local Folder">
		{#snippet menuItems()}
			<ToolbarMenuItem
				text="Open Directory"
				Icon={FolderOpenIcon}
				disabled={!hasDirectoryPicker}
				onclick={pickDirectory}
			/>
			{#if dirHandle}
				<ToolbarMenuItem
					text="Refresh"
					Icon={RefreshCcwIcon}
					iconClass={isLoading ? 'animate-spin' : ''}
					disabled={isLoading}
					onclick={loadEntries}
				/>
			{/if}
		{/snippet}
	</Toolbar>

	<section class="p-4">
		{#if hasDirectoryPicker !== undefined}
			<FolderApiNotice
				supported={hasDirectoryPicker}
				fallbackText="This page cannot browse folders without it."
			/>
		{/if}

		{#if !hasDirectoryPicker}
			<!-- nothing to browse -->
		{:else if !dirHandle}
			<div class="flex flex-col items-center justify-center gap-4 p-12">
				<FolderOpenIcon class="h-16 w-16 opacity-30" />
				<p class="text-lg opacity-60">Select a directory to browse its contents.</p>
				{#if storedHandle}
					<button class="btn btn-warning" onclick={reconnect}>
						Reconnect to {storedHandle.name}/
					</button>
				{/if}
				<button class="btn btn-primary gap-2" onclick={pickDirectory}>
					<FolderOpenIcon class="h-5 w-5" />
					Open Directory
				</button>
			</div>
		{:else if isLoading}
			<div class="flex items-center justify-center p-8">
				<span class="loading loading-spinner loading-lg"></span>
			</div>
		{:else if entries.length === 0}
			<div class="alert alert-info">
				<span>Directory "{dirName}" is empty.</span>
			</div>
		{:else}
			<p class="mb-2 text-sm opacity-60">
				Browsing: <span class="font-mono font-semibold">{dirName}/</span> ({
					entries.filter((e) => e.depth === 0).length
				}
				entries)
			</p>

			<!-- Filesystem Treeview -->
			<div class="mb-4 overflow-x-auto overflow-y-auto" style="height: 400px;">
				<table class="table-zebra table-sm table">
					<thead>
						<tr>
							<th>Name</th>
							<th>Size</th>
							<th>Last Modified</th>
						</tr>
					</thead>
					<tbody>
						{#each entries as entry}
							<tr
								class={[
									'cursor-pointer hover',
									{ 'bg-secondary': selectedEntry?.path === entry.path }
								]}
								onclick={() => onEntryClick(entry)}
							>
								<td class="font-mono text-sm">
									<span
										class="flex items-center gap-1"
										style="padding-left: {entry.depth * 1.25}rem"
									>
										{#if entry.kind === 'directory'}
											{#if entry.expanded}
												<FolderOpenIcon class="h-4 w-4 shrink-0 opacity-60" />
											{:else}
												<FolderIcon class="h-4 w-4 shrink-0 opacity-60" />
											{/if}
										{:else}
											<FileIcon class="h-4 w-4 shrink-0 opacity-60" />
										{/if}
										{entry.name}
									</span>
								</td>
								<td class="text-sm">{entry.kind === 'file' ? formatSize(entry.size) : '--'}</td>
								<td class="text-sm">{formatDate(entry.lastModified)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			{#if selectedEntry && showPreviewPanel}
				<div class="border-base-300 mt-6 rounded-lg border">
					<!-- Panel header -->
					<div
						class="border-base-300 bg-base-200 flex items-center justify-between rounded-t-lg border-b px-4 py-2"
					>
						<h3 class="text-lg font-semibold">{selectedEntry.name}</h3>
						<button
							class="btn btn-sm btn-ghost btn-square"
							onclick={() => {
								showPreviewPanel = false;
								selectedEntry = null;
							}}
							aria-label="Close preview"
						>
							<XIcon class="h-4 w-4" />
						</button>
					</div>
					<div class="p-4">
						{#if isPreviewLoading}
							<div class="flex items-center justify-center p-4">
								<span class="loading loading-spinner loading-md"></span>
							</div>
						{:else}
							{#if Object.keys(fileMeta).length > 0}
								<div class="mb-4">
									<table class="table-sm table w-auto">
										<tbody>
											{#each Object.entries(fileMeta) as [key, value]}
												<tr>
													<td class="pr-4 font-semibold opacity-70">{key}</td>
													<td class="font-mono text-sm">{value}</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							{/if}

							<h4 class="mb-1 text-sm font-semibold opacity-70">Preview (first 20 lines)</h4>
							<pre
								class="bg-base-200 overflow-x-auto rounded-lg p-4 font-mono text-sm whitespace-pre-wrap"
								>{preview}</pre>
						{/if}
					</div>
				</div>
			{/if}
		{/if}
	</section>

	<Fab onclick={onFab} />
</main>
