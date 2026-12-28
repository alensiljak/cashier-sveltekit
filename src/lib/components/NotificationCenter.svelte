<script lang="ts">
	/**
	 * Collects what the notification bell shows, and its list (see services/notices.ts). Mounted
	 * once, in the layout. Nothing here contacts a channel: it reads this device and what is
	 * already known in this session.
	 */
	import { onMount, untrack } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import { dismissMissingChanges } from '#lib/services/missingChanges';
	import { ledgerStale, noticesOpen, noticeSummary } from '#lib/services/noticeStore';
	import { loadSavedState } from '#lib/services/noticeSources';
	import { buildNotices, emptySavedState, summarize, type NoticeAct } from '#lib/services/notices';
	import { needRefresh, updateApp } from '#lib/services/pwaUpdate';
	import { markSignedOutSeen, onSignedOut } from '#lib/services/signOut';
	import { syncOptions } from '#lib/services/syncOptions.svelte';
	import { flush, refreshAllWaiting, uploadQueue } from '#lib/services/uploadQueue';
	import { formatAge } from '#lib/sync/channel';
	import { syncHub } from '#lib/sync/hub';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import { onRevocationsApplied } from '#lib/sync/revocations';
	import Notifier from '#lib/utils/notifier';

	/** For what changes without any signal here, such as a transaction falling due. */
	const REFRESH_INTERVAL_MS = 60_000;

	let saved = $state.raw(emptySavedState());
	let ledgerErrors = $state(0);
	let reloading = $state(false);
	let now = $state(new Date());

	let reading: Promise<void> | undefined;
	let again = false;

	/** One read at a time; a request during a read makes it read once more. */
	function refresh(): Promise<void> {
		if (reading) {
			again = true;
			return reading;
		}
		reading = (async () => {
			do {
				again = false;
				saved = await loadSavedState(saved);
			} while (again);
			now = new Date();
		})().finally(() => (reading = undefined));
		return reading;
	}

	const channels = $derived(
		syncHub.enabled.map((c) => ({
			id: c.id,
			label: c.label,
			href: c.href,
			snapshot: syncHub.snapshotOf(c.id)
		}))
	);
	const anyBusy = $derived(
		channels.some((c) => c.snapshot.busy || c.snapshot.status === 'checking')
	);
	const uploading = $derived($uploadQueue.s3.uploading || $uploadQueue.webdav.uploading);

	const notices = $derived(
		buildNotices({
			...saved,
			queue: $uploadQueue,
			channels,
			staleSync:
				syncHub.loaded && syncHub.overall === 'stale'
					? {
							lastSync: syncHub.newestSync ? formatAge(syncHub.newestSync, now) : null
						}
					: null,
			ledgerErrors,
			ledgerStale: $ledgerStale,
			updateAvailable: $needRefresh
		})
	);

	$effect(() => noticeSummary.set(summarize(notices)));

	// An empty list has nothing to show, and the bell that opened it is gone.
	$effect(() => {
		if (!notices.length) noticesOpen.set(false);
	});

	// A sync or an upload can find or resolve things, and Peer Sync can bring introductions.
	$effect(() => {
		void anyBusy;
		void uploading;
		void peerConnection.presence.introductions;
		void $noticesOpen;
		// A read starts from what was read before, which must not run this again.
		untrack(() => void refresh());
	});

	// A dismissal on a page, a removal there, or running a due transaction.
	afterNavigate(() => {
		noticesOpen.set(false);
		void refresh();
	});

	onMount(() => {
		if (!syncOptions.loaded) void syncOptions.load();
		void syncHub.load();
		void refreshAllWaiting();

		const onVisible = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		document.addEventListener('visibilitychange', onVisible);
		const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
		const unsubscribers = [
			onSignedOut(() => void refresh()),
			onRevocationsApplied(() => void refresh()),
			fullLedgerService.loaded.subscribe((loaded) => {
				if (loaded) void countLedgerErrors();
			})
		];

		return () => {
			document.removeEventListener('visibilitychange', onVisible);
			clearInterval(timer);
			for (const unsubscribe of unsubscribers) unsubscribe();
			noticeSummary.set({ total: 0, attention: 0, waiting: false });
		};
	});

	async function countLedgerErrors() {
		try {
			const errors = (await fullLedgerService.getErrors()) as Array<{ severity: string }>;
			ledgerErrors = errors.filter((e) => e.severity === 'error').length;
		} catch {
			// The ledger is loading again; it reports back when done.
		}
	}

	async function run(act: NoticeAct) {
		try {
			switch (act.type) {
				case 'upload':
					await flush(act.channel, { manual: true });
					break;
				case 'reload-ledger':
					reloading = true;
					await reloadLedgerFromOpfs();
					break;
				case 'update-app':
					await updateApp();
					break;
				case 'dismiss-signed-out':
					await markSignedOutSeen();
					break;
				case 'dismiss-evictions':
					await peerConnection.presence.reloadRevocations();
					await peerConnection.presence.markEvictionsSeen();
					break;
				case 'dismiss-missing':
					await dismissMissingChanges(act.entry);
					break;
			}
		} catch (e) {
			Notifier.error(e instanceof Error ? e.message : String(e));
		} finally {
			reloading = false;
			await refresh();
		}
	}

	const close = () => noticesOpen.set(false);

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') close();
	}
</script>

<svelte:window onkeydown={$noticesOpen ? onKeydown : undefined} />

{#if $noticesOpen && notices.length}
	<div class="modal modal-open modal-top sm:modal-middle" role="dialog" aria-labelledby="notices">
		<div class="modal-box mx-auto max-w-lg p-4">
			<h2 id="notices" class="pb-3 text-lg font-bold">Notifications</h2>
			<ul class="space-y-2">
				{#each notices as notice (notice.id)}
					<li class="rounded-box bg-base-200 flex items-start gap-2 p-3" data-testid="notice">
						<span class="pt-0.5">
							{#if notice.level === 'error'}
								<CircleAlertIcon size={18} class="text-error" />
							{:else if notice.level === 'warning'}
								<TriangleAlertIcon size={18} class="text-warning" />
							{:else if notice.level === 'upload'}
								<ArrowUpIcon size={18} />
							{:else}
								<InfoIcon size={18} class="text-info" />
							{/if}
						</span>
						<div class="min-w-0 flex-1">
							<p class="text-sm font-semibold wrap-break-word">{notice.title}</p>
							{#if notice.detail}
								<p class="text-xs wrap-break-word whitespace-pre-line opacity-70">
									{notice.detail}
								</p>
							{/if}
							{#if notice.link || notice.action}
								<div class="flex justify-end gap-2 pt-1">
									{#if notice.link}
										<a class="btn btn-ghost btn-xs" href={notice.link.href} onclick={close}>
											{notice.link.label}
										</a>
									{/if}
									{#if notice.action}
										{const action = $derived(notice.action)}
										<button
											type="button"
											class="btn btn-neutral btn-xs"
											disabled={action.busy || (action.act.type === 'reload-ledger' && reloading)}
											onclick={() => run(action.act)}
										>
											{action.label}
										</button>
									{/if}
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost btn-sm" onclick={close}>Close</button>
			</div>
		</div>
		<button
			type="button"
			class="modal-backdrop"
			aria-label="Close notifications"
			onclick={close}
		></button>
	</div>
{/if}
