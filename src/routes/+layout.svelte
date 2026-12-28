<script lang="ts">
	// Stylesheets
	import '../app.css';
	// libs
	import { useSwipe, type SwipeCustomEvent } from 'svelte-gestures';
	// import Navigation from '#lib/components/navigation.svelte';
	// PWA
	import { onMount } from 'svelte';
	import { desktopNavVisible, drawerState } from '#lib/data/mainStore';
	import NavigationV3 from '#lib/components/navigation.svelte';
	import Notifier from '#lib/utils/notifier';
	import { ensureInitialized, finishInitialization } from '#lib/data/initializer';
	import { goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { announceTab } from '#lib/utils/appTabs';
	import { markStaleOnOpfsChanges } from '#lib/services/opfsChangeNotice';
	import { settingsQuestion } from '#lib/sync/settingsQuestion';
	import { trustRequest } from '#lib/sync/trustRequest';
	import { storageQuestion } from '#lib/services/folder/storageQuestion';
	import { setSafetyHook } from '#lib/storage/safetyHook';

	let { children } = $props();

	// The notifications read the stores, so they wait until the app has started.
	let started = $state(false);

	// Set before any page can run an operation that removes or replaces data.
	setSafetyHook(async (operation) => {
		const { safetySnapshot } = await import('#lib/services/history/history');
		await safetySnapshot(operation);
	});

	// Immediate feedback while a client-side navigation is in flight — some
	// routes take ~1s to render, and without this the tap/click looks like it
	// did nothing. Touch devices get a visible top progress bar (cursor changes
	// are invisible there); desktop/mouse users additionally get a wait cursor.
	let isNavigating = $derived(navigating.to !== null);

	$effect(() => {
		document.documentElement.classList.toggle('app-navigating', isNavigating);
	});

	onMount(() => {
		// Lets other tabs know this one is open (see utils/appTabs.ts).
		announceTab();

		// Other tabs changed .bean files: show the stale indicator (see services/opfsChangeNotice.ts).
		const stopOpfsWatch = markStaleOnOpfsChanges();

		// Expose read-only page tools to browser AI agents via WebMCP (experimental;
		// no-op in browsers without the API). The tools load the ledger on demand,
		// so they do not wait for app initialization.
		void import('#lib/services/webmcp')
			.then(({ registerWebMcpTools }) => registerWebMcpTools())
			.catch((err) => console.error('WebMCP tool registration failed:', err));

		// Surface otherwise-silent failures (e.g. the sync/beancount redirect bug)
		// loudly in the console instead of letting them fail invisibly.
		window.addEventListener('error', (event) => {
			console.error('[GlobalError]', event.error ?? event.message, event);
		});
		window.addEventListener('unhandledrejection', (event) => {
			console.error('[UnhandledRejection]', event.reason);
		});

		return stopOpfsWatch;
	});

	onMount(async () => {
		// Register the service worker first: it must not depend on the engine starting,
		// otherwise a failed start (e.g. offline) would also prevent offline support/updates.
		void import('#lib/services/pwaUpdate')
			.then(({ initPwa }) => initPwa())
			.catch((err) => console.error('PWA init failed:', err));

		// Early, so that the Devices page does not take that device for this one.
		void import('#lib/services/restoredDevice')
			.then(({ releaseRestoredDevice }) => releaseRestoredDevice())
			.catch((err) => console.error('Releasing the restored device failed:', err));

		// Initialize the Ledger service.
		let initialized = false;
		try {
			initialized = await initializeApp();
		} catch (err) {
			console.error('App initialization failed:', err);
		}
		// Whether or not the engine started, as most notices do not need it.
		started = true;
		// Whether or not the engine started, as the history does not need it either.
		void import('#lib/services/history/history')
			.then(({ watchHistory }) => watchHistory())
			.catch((err) => console.error('History failed to start:', err));

		// Whether or not the engine started: what waits to be uploaded does not need it.
		const startUploads = () =>
			import('#lib/services/uploadQueue')
				.then(({ startUploadQueue }) => startUploadQueue())
				.catch((err) => console.error('Upload queue failed to start:', err));

		if (!initialized) {
			void startUploads();
			Notifier.error('Failed to initialize the engine.');
			return;
		}

		const { initNotifications } = await import('#lib/services/notificationService');
		initNotifications();

		// Move to the key-derived device ID once everything this device wrote has been uploaded.
		void import('#lib/sync/deviceIdSwitch')
			.then(({ switchDeviceIdIfReady }) => switchDeviceIdIfReady())
			.then((r) => {
				if (r.switched) console.info('[device-id] Switched to the key-derived ID', r.id);
				else if (r.reason === 'unsent-changes') {
					console.info('[device-id] Not switching yet: changes are waiting to be uploaded');
				}
			})
			.catch((err) => console.error('Device ID switch failed:', err))
			// After the switch, so that nothing is uploaded under an ID that is being replaced.
			.then(startUploads);
	});
	async function initializeApp(): Promise<boolean> {
		const { needsOnboarding } = await ensureInitialized();
		if (needsOnboarding) {
			// An invite link sets a new device up itself, and a redirect would lose the invite.
			if (page.url.pathname !== '/pair') await goto('/onboarding');
			return true;
		}

		try {
			await finishInitialization();
			console.log('FullLedgerService loaded and ready');
			return true;
		} catch (err) {
			console.error('Failed to initialize FullLedgerService:', err);
			Notifier.error('Failed to initialize the engine.' + err);
			return false;
		}
	}

	function handleSwipe(e: SwipeCustomEvent) {
		if (e.detail.direction == 'right') {
			drawerState.update((state) => true);
		}
		if (e.detail.direction == 'left') {
			drawerState.update((state) => false);
		}
	}

	function handleDrawerSideSwipe(e: SwipeCustomEvent) {
		if (e.detail.direction == 'left') {
			drawerState.update((state) => false);
		}
	}
</script>

{#if isNavigating}
	<div class="nav-progress bg-primary" aria-hidden="true"></div>
{/if}

<svelte:head>
	<title>Cashier</title>

	<!-- PWA -->
	<base href="/" />
</svelte:head>

<div class="drawer h-screen {$desktopNavVisible ? 'lg:drawer-open' : ''}">
	<!-- sidebar as modal on mobile; pinned open on desktop when desktopNavVisible -->
	<input type="checkbox" id="drawer-modal" class="drawer-toggle" bind:checked={$drawerState} />
	<div class="drawer-content h-screen">
		<main
			class="bg-base-300 h-full touch-pan-y overflow-auto"
			{...useSwipe(handleSwipe, () => ({
				timeframe: 350,
				minSwipeDistance: 25,
				touchAction: 'pan-y'
			}))}
		>
			{@render children()}
		</main>
	</div>
	<div
		class="drawer-side"
		{...useSwipe(handleDrawerSideSwipe, () => ({
			timeframe: 350,
			minSwipeDistance: 25,
			touchAction: 'pan-y'
		}))}
	>
		<label for="drawer-modal" class="drawer-overlay"></label>
		<div class="bg-base-200 h-screen w-[288px] overflow-y-auto">
			<NavigationV3 />
		</div>
	</div>
</div>

<!-- A sync from any page can run into these. -->
{#if $storageQuestion}
	{#await import('#lib/components/StorageDialog.svelte') then { default: Dialog }}
		<Dialog />
	{/await}
{/if}

{#if $trustRequest}
	{#await import('#lib/components/TrustDevicesDialog.svelte') then { default: Dialog }}
		<Dialog />
	{/await}
{/if}

{#if $settingsQuestion}
	{#await import('#lib/components/SettingsQuestionDialog.svelte') then { default: Dialog }}
		<Dialog />
	{/await}
{/if}

{#if started}
	{#await import('#lib/components/NotificationCenter.svelte') then { default: NotificationCenter }}
		<NotificationCenter />
	{/await}
{/if}

{#await import('#lib/components/OfflineReadyToast.svelte') then { default: OfflineReadyToast }}
	<OfflineReadyToast />
{/await}

<style>
	.nav-progress {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		z-index: 1000;
		transform-origin: left;
		animation: nav-progress-grow 1s ease-out infinite;
	}

	@keyframes nav-progress-grow {
		0% {
			transform: scaleX(0);
			opacity: 1;
		}
		70% {
			transform: scaleX(0.85);
			opacity: 1;
		}
		100% {
			transform: scaleX(0.95);
			opacity: 0.6;
		}
	}
</style>
