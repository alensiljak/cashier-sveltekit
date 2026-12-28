<script lang="ts">
	import { page } from '$app/state';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import appService from '#lib/services/appService';
	import { ISODATEFORMAT, LONGTIMEFORMAT } from '#lib/constants';
	import { formatDate } from '#lib/utils/dates';
	import Notifier from '#lib/utils/notifier';
	import ArrowDownNarrowWideIcon from '@lucide/svelte/icons/arrow-down-narrow-wide';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import FileDownIcon from '@lucide/svelte/icons/file-down';
	import Share2Icon from '@lucide/svelte/icons/share-2';
	import { onMount } from 'svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';

	Notifier.init();

	const dataType = page.params.dataType;

	let output = $state('');
	let canUseWebShare = $state(false);

	onMount(async () => {
		canUseWebShare = supportsWebShare();

		await loadData();
	});

	function supportsWebShare() {
		if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
			return false;
		}

		if (!window.isSecureContext) {
			return false;
		}

		if (typeof navigator.canShare !== 'function') {
			return true;
		}

		const shareFile = new File([''], 'journal.bean', { type: 'text/plain' });
		return navigator.canShare({ files: [shareFile] });
	}

	async function loadData() {
		output = await appService.getWorkingSetSource();
	}

	async function onSortByDateClick() {
		if (!output) {
			Notifier.info('Nothing to sort.');
			return;
		}
		output = await appService.sortTransactionsByDate(output);
	}

	async function onCopyClick() {
		if (!output) {
			Notifier.info('The content is empty.');
			return;
		}

		await navigator.clipboard.writeText(output);

		Notifier.success('Data copied to clipboard');
	}

	async function onDownloadClick() {
		const now = new Date();
		const fileName = `${dataType}_${formatDate(now, ISODATEFORMAT)}_${formatDate(now, LONGTIMEFORMAT)}.ledger`;

		// Save file
		const blob = new Blob([output], { type: 'text/plain' });
		const url = URL.createObjectURL(blob);

		const link = document.createElement('a');
		link.download = fileName;
		link.href = url;

		link.click();
		link.remove();
		URL.revokeObjectURL(url);
	}

	async function onShareClick() {
		if (!output) {
			Notifier.info('The content is empty.');
			return;
		}

		// const file = new File([output], fileName, { type: 'text/plain' });

		if (!window.isSecureContext) {
			Notifier.error(
				'Sharing requires a secure context (HTTPS or localhost). Please use Download instead.'
			);
			return;
		}
		if (!navigator.canShare) {
			Notifier.error('This browser does not support sharing. Please use Download instead.');
			return;
		}
		// if (!navigator.canShare({ files: [file] })) {
		// 	Notifier.error('This browser cannot share files from this page. Please use Download instead.');
		// 	return;
		// }

		const today = new Date().toISOString().slice(0, 10);

		try {
			await navigator.share({
				// files: [file],
				title: `Cashier ${dataType} export (${today})`,
				// text: `Cashier ${dataType} export`
				text: output
			});
		} catch (error: unknown) {
			if (error instanceof DOMException) {
				switch (error.name) {
					case 'AbortError':
						Notifier.info('Share canceled.');
						return;
					case 'NotAllowedError':
						Notifier.error(
							'File sharing is not supported in this browser. Please use Download instead.'
						);
						return;
					case 'InvalidStateError':
						Notifier.error(
							'A share operation is already in progress. Please try again in a moment.'
						);
						return;
				}
			}

			console.error('Share failed', error);
			Notifier.error('Unable to share in this browser. Please use Download instead.');
		}
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Export {dataType}">
		{#snippet actions()}
			<HelpButton topic="export" />
		{/snippet}
		{#snippet menuItems()}
			<ToolbarMenuItem
				text="Sort by Date"
				Icon={ArrowDownNarrowWideIcon}
				onclick={onSortByDateClick}
			/>
		{/snippet}
	</Toolbar>

	<main class="flex grow flex-col p-1">
		<p>Note: Journal is exported in ledger format.</p>

		<textarea
			class="textarea mt-3 w-full overflow-auto p-2 whitespace-nowrap"
			rows="20"
			placeholder="Enter some long form content."
			bind:value={output}
		></textarea>

		<!-- action buttons -->
		<div
			class={[
				'my-3 grid gap-3 py-3',
				{ 'grid-cols-3': canUseWebShare, 'grid-cols-2': !canUseWebShare }
			]}
		>
			<!-- copy to clipboard -->
			<button class="btn btn-primary w-full" onclick={onCopyClick}>
				<CopyIcon />
				<span>Copy</span>
			</button>
			<!-- pCloud Save ?-->
			<!-- WebShare -->
			{#if canUseWebShare}
				<button class="btn btn-primary w-full" onclick={onShareClick}>
					<Share2Icon />
					<span>Share</span>
				</button>
			{/if}
			<!-- Download -->
			<button class="btn btn-primary w-full" onclick={onDownloadClick}>
				<FileDownIcon />
				<span>Download</span>
			</button>
		</div>
	</main>
</main>
