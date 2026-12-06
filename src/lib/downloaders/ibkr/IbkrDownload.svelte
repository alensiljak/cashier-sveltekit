<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { DownloadProgress } from '../types';
	import type { StagedReport } from '../staging';
	import { clearFlexCredentials, loadFlexCredentials, saveFlexCredentials } from './credentials';
	import { defaultFrom } from './flexDownload';
	import { downloadAndReview, listSavedReports, reviewSavedReport } from './run';

	const STAGE_TEXT: Record<DownloadProgress, string> = {
		requesting: 'Requesting the report…',
		waiting: 'Waiting for IBKR to prepare it…',
		downloading: 'Downloading…'
	};

	let open = $state(false);
	let token = $state('');
	let queryId = $state('');
	let saved = $state(false);
	let from = $state(defaultFrom(new Date()));
	let stage = $state<DownloadProgress | null>(null);
	let error = $state('');
	let reports = $state<StagedReport[]>([]);
	let controller: AbortController | null = null;

	onMount(async () => {
		const credentials = await loadFlexCredentials();
		if (credentials) {
			token = credentials.token;
			queryId = credentials.queryId;
			saved = true;
		}
		reports = await listSavedReports();
	});

	async function start() {
		error = '';
		controller = new AbortController();
		stage = 'requesting';
		try {
			const secrets = await saveFlexCredentials(token, queryId);
			saved = true;
			await downloadAndReview(
				secrets,
				{ from },
				{ signal: controller.signal, onProgress: (s) => (stage = s) }
			);
			await goto('/importers/review');
		} catch (e) {
			if (!controller?.signal.aborted) error = e instanceof Error ? e.message : String(e);
			reports = await listSavedReports();
		} finally {
			stage = null;
			controller = null;
		}
	}

	async function review(report: StagedReport) {
		error = '';
		try {
			await reviewSavedReport(report);
			await goto('/importers/review');
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	async function forget() {
		await clearFlexCredentials();
		token = queryId = '';
		saved = false;
	}
</script>

<button class="btn btn-sm" onclick={() => (open = !open)}>Download</button>

{#if open}
	<div class="basis-full flex flex-col gap-2 rounded-box bg-base-100 p-3">
		<label class="form-control">
			<span class="label-text text-xs">Flex token</span>
			<input
				class="input input-bordered input-sm"
				type="password"
				autocomplete="off"
				bind:value={token}
			/>
		</label>
		<label class="form-control">
			<span class="label-text text-xs">Flex query ID</span>
			<input class="input input-bordered input-sm" inputmode="numeric" bind:value={queryId} />
		</label>
		<label class="form-control">
			<span class="label-text text-xs">From</span>
			<input class="input input-bordered input-sm" type="date" bind:value={from} />
		</label>
		<p class="text-xs opacity-70">
			The token and query ID stay on this device (never synced or exported in plain text). Revoke the
			token in IBKR Account Management → Flex Web Service.
		</p>
		{#if error}<p class="text-error text-sm">{error}</p>{/if}
		<div class="flex flex-wrap items-center gap-2">
			{#if stage}
				<span class="loading loading-spinner loading-sm"></span>
				<span class="text-sm">{STAGE_TEXT[stage]}</span>
				<button class="btn btn-sm" onclick={() => controller?.abort()}>Cancel</button>
			{:else}
				<button class="btn btn-primary btn-sm" onclick={start} disabled={!token || !queryId}>
					Download and review
				</button>
				{#if saved}
					<button class="btn btn-ghost btn-sm" onclick={forget}>Forget credentials</button>
				{/if}
			{/if}
		</div>
		{#if reports.length}
			<div class="flex flex-col gap-1">
				<span class="text-xs opacity-70">Saved reports (review without downloading)</span>
				{#each reports as report (report.path)}
					<button class="btn btn-ghost btn-xs justify-start" onclick={() => review(report)}>
						{report.name}
					</button>
				{/each}
			</div>
		{/if}
	</div>
{/if}
