<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ArrowDownToLineIcon from '@lucide/svelte/icons/arrow-down-to-line';
	import SaveIcon from '@lucide/svelte/icons/save';
	import XIcon from '@lucide/svelte/icons/x';
	import * as OpfsLib from '#lib/utils/opfslib.js';
	import Notifier from '#lib/utils/notifier';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';

	Notifier.init();

	const filePath = $derived(page.url.searchParams.get('file') ?? '');

	let fileContent = $state('');
	let originalContent = $state('');
	let hasUnsavedChanges = $state(false);
	let isLoading = $state(true);
	let isSaving = $state(false);
	let textareaEl: HTMLTextAreaElement = $state()!;

	onMount(async () => {
		if (!filePath) {
			goto('/opfs');
			return;
		}

		try {
			const content = await OpfsLib.readFile(filePath);
			fileContent = content ?? '';
			originalContent = fileContent;
		} catch (error: any) {
			Notifier.error(error.message || 'Failed to read file');
		} finally {
			isLoading = false;
		}
	});

	async function saveFile() {
		if (!hasUnsavedChanges) return;

		isSaving = true;
		try {
			await OpfsLib.saveFile(filePath, fileContent);
			originalContent = fileContent;
			hasUnsavedChanges = false;
			// A .bean file was manually edited — drop the binary cache so the next
			// ledger load re-parses fresh source instead of serving a stale snapshot.
			// We use deleteCache (lazy) rather than invalidate (eager) because the
			// user may not navigate to a ledger page immediately after saving.
			if (filePath.endsWith('.bean')) {
				await fullLedgerService.deleteCache();
			}
			Notifier.success('File saved successfully');
		} catch (error: any) {
			Notifier.error(error.message || 'Failed to save file');
		} finally {
			isSaving = false;
		}
	}

	function close() {
		goto('/opfs');
	}

	function scrollToBottom() {
		textareaEl.focus();
		textareaEl.setSelectionRange(textareaEl.value.length, textareaEl.value.length);
		textareaEl.scrollTop = textareaEl.scrollHeight;
	}

	function onContentChange(event: Event) {
		const target = event.target as HTMLTextAreaElement;
		fileContent = target.value;
		hasUnsavedChanges = fileContent !== originalContent;
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar title={filePath || 'Edit File'} />

	<div class="border-base-300 flex items-center gap-2 border-b px-4 py-2">
		<button
			class="btn btn-primary btn-sm gap-2"
			onclick={saveFile}
			disabled={isSaving || !hasUnsavedChanges}
		>
			<SaveIcon class="h-4 w-4" />
			{isSaving ? 'Saving...' : 'Save'}
		</button>
		{#if hasUnsavedChanges}
			<span class="text-warning text-sm">*Unsaved changes</span>
		{/if}
		<div class="flex-1"></div>
		<button class="btn btn-ghost btn-sm" onclick={scrollToBottom} title="Go to end">
			<ArrowDownToLineIcon class="h-4 w-4" />
			<span class="hidden sm:inline">End</span>
		</button>
		<button class="btn btn-ghost btn-sm gap-2" onclick={close}>
			<XIcon class="h-4 w-4" />
			Close
		</button>
	</div>

	{#if isLoading}
		<div class="flex flex-1 items-center justify-center">
			<span class="loading loading-spinner loading-md"></span>
		</div>
	{:else}
		<textarea
			bind:this={textareaEl}
			class="textarea w-full flex-1 resize-none rounded-none border-0 font-mono text-sm focus:outline-none"
			oninput={onContentChange}
			>{fileContent}</textarea>
	{/if}
</main>
