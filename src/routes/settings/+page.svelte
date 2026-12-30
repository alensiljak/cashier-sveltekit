<script lang="ts">
	import { onMount } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { get } from 'svelte/store';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import { SettingKeys, settings, DeviceSettingKeys, deviceSettings } from '#lib/settings';
	import { DATE_FORMAT_DEFAULT, SHORT_DATE_FORMAT_DEFAULT } from '#lib/constants';
	import Notifier from '#lib/utils/notifier';
	import appService from '#lib/services/appService';
	import { goto } from '$app/navigation';
	import {
		DateFormatStore,
		DefaultCurrencyStore,
		PendingSettingsStore,
		ShortDateFormatStore
	} from '#lib/data/mainStore.js';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import CashierCardTemplate from '#lib/components/CashierCardTemplate.svelte';
	import BellIcon from '@lucide/svelte/icons/bell';
	import BookOpenIcon from '@lucide/svelte/icons/book-open';
	import BoxIcon from '@lucide/svelte/icons/box';
	import ChartPieIcon from '@lucide/svelte/icons/chart-pie';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileBraces from '@lucide/svelte/icons/file-braces';
	import CloudUploadIcon from '@lucide/svelte/icons/cloud-upload';
	import FlaskConicalIcon from '@lucide/svelte/icons/flask-conical';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import LandmarkIcon from '@lucide/svelte/icons/landmark';
	import CommonDefaultsForm from '#lib/accountResolution/CommonDefaultsForm.svelte';
	import MicIcon from '@lucide/svelte/icons/mic';
	import SmartphoneIcon from '@lucide/svelte/icons/smartphone';
	import TrendingDownIcon from '@lucide/svelte/icons/trending-down';
	import { syncOptions, type SyncOption } from '#lib/services/syncOptions.svelte';
	import Fab from '#lib/components/FAB.svelte';
	import { page } from '$app/state';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import {
		AA_DEFINITION_FILE,
		DEMO_AA_FILE,
		DEMO_BOOK_FILE,
		DEMO_DIR,
		DEMO_ROOT_INVESTMENT_ACCOUNT,
		USER_BOOK_FILENAME
	} from '#lib/constants';
	import { saveFile, fileExists } from '#lib/utils/opfslib';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import DestroyStoreDialog from '#lib/components/DestroyStoreDialog.svelte';
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import EraseDeviceDialog from '#lib/components/EraseDeviceDialog.svelte';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import demoDataService from '#lib/services/demoDataService';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import { getScxStore } from '#lib/storage/scxStoreRegistry';
	import {
		NOTIFICATION_TIME_DEFAULT,
		scheduleNotificationCheck
	} from '#lib/services/notificationService';
	import { requestNotificationPermission } from '#lib/utils/webNotification';
	import { loadProxySettings, saveProxySettings } from '#lib/services/prices/proxyFetch';
	import { hasSecurityKey } from '#lib/services/securityKey';
	import { configuredFolders } from '#lib/services/folder/folders';
	import { convertToNewKey } from '#lib/services/folder/storage';

	Notifier.init();

	const dateFormatOptions = [
		{ label: '29 Aug 2026', value: 'D MMM YYYY' },
		{ label: 'Aug 29, 2026', value: 'MMM D, YYYY' },
		{ label: '2026-08-29 (ISO)', value: 'YYYY-MM-DD' },
		{ label: '29/08/2026', value: 'DD/MM/YYYY' },
		{ label: '08/29/2026', value: 'MM/DD/YYYY' }
	];

	const shortDateFormatOptions = [
		{ label: 'Aug 05', value: 'MMM DD' },
		{ label: '5.8.', value: 'D.M.' },
		{ label: '5/8', value: 'D/M' },
		{ label: '8/5 (US)', value: 'M/D' },
		{ label: '05.08.', value: 'DD.MM.' },
		{ label: '05/08', value: 'DD/MM' },
		{ label: '08/05 (US)', value: 'MM/DD' }
	];

	const syncOptionRows: { option: SyncOption; label: string; configHref: string }[] = [
		{ option: 'webdav', label: 'WebDAV', configHref: '/settings/webdav-cfg' },
		{ option: 's3', label: 'S3', configHref: '/settings/s3-cfg' },
		{ option: 'peer', label: 'Peer Sync', configHref: '/sync/peer/setup' }
	];

	let ledgerCacheEnabled = $state<boolean>(true);
	let currency = $state<string>();
	let bookCurrencies = $state<string[]>([]);
	let bookFilename = $state<string | null>(null);
	let assetAllocationDefinition = $state<string | null>(null);
	let rootInvestmentAccount = $state<string>();
	let dateFormat = $state<string>(DATE_FORMAT_DEFAULT);
	let shortDateFormat = $state<string>(SHORT_DATE_FORMAT_DEFAULT);
	let notificationsEnabled = $state<boolean>(false);
	let notificationTime = $state<string>(NOTIFICATION_TIME_DEFAULT);
	let proxyUrl = $state('');
	let proxyKey = $state('');
	// The form stays disabled until the initial load has populated the fields, so an
	// edit made while loadData() is still running is not clobbered when it completes.
	let loaded = $state(false);
	let demoActive = $state(false);
	let showDemoLoadConfirm = $state(false);
	let showDemoRemoveConfirm = $state(false);
	let demoBusy = $state(false);
	let resetTarget = $state<'xacts' | 'scx' | null>(null);
	let resetBusy = $state(false);
	let destroyTarget = $state<'xacts' | 'scx' | 'settings' | null>(null);
	let keySet = $state(false);
	let keyDialog = $state<'set' | 'verify-for-change' | 'new' | null>(null);
	let verifiedCurrentKey = $state<string>();
	let showEraseDevice = $state(false);

	const STORE_ROWS = [
		{ target: 'xacts', label: 'Working set' },
		{ target: 'scx', label: 'Scheduled transactions' }
	] as const;
	/** The shared settings can be destroyed too, but are never reset. */
	const DESTROY_ROWS = [{ target: 'settings', label: 'Shared settings' }, ...STORE_ROWS] as const;

	const RESET_LABELS = { xacts: 'transaction', scx: 'scheduled transaction' } as const;

	// Live records and encoded state size per store; the gap between a large size and few
	// records is what a reset reclaims.
	let storeStats = $state<Record<'xacts' | 'scx', { records: number; bytes: number } | null>>({
		xacts: null,
		scx: null
	});

	async function loadStoreStats(target: 'xacts' | 'scx') {
		const store = target === 'xacts' ? await getXactStore() : await getScxStore();
		if (!(await store.isInitialized())) {
			storeStats[target] = null;
			return;
		}
		storeStats[target] = {
			records: (await store.list()).length,
			bytes: (await store.exportState()).length
		};
	}

	const formatBytes = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

	$effect(() => {
		const unsubscribe: (() => void)[] = [];
		let cancelled = false;
		for (const target of ['xacts', 'scx'] as const) {
			void loadStoreStats(target);
			void (target === 'xacts' ? getXactStore() : getScxStore()).then((store) => {
				if (cancelled) return;
				unsubscribe.push(store.subscribe(() => void loadStoreStats(target)));
			});
		}
		return () => {
			cancelled = true;
			unsubscribe.forEach((u) => u());
		};
	});

	// A reset throws away the store's whole history, so it is only offered for an empty store.
	async function onResetClick(target: 'xacts' | 'scx') {
		const store = target === 'xacts' ? await getXactStore() : await getScxStore();
		if (!(await store.isInitialized())) {
			Notifier.info(`There is no ${RESET_LABELS[target]} store on this device yet.`);
			return;
		}
		if ((await store.list()).length > 0) {
			Notifier.error(
				target === 'xacts'
					? 'Empty the working set first (Journal → Delete All).'
					: 'Delete all scheduled transactions first.'
			);
			return;
		}
		resetTarget = target;
	}

	async function resetStore() {
		const target = resetTarget;
		if (!target) return;
		resetBusy = true;
		try {
			await (target === 'xacts' ? await getXactStore() : await getScxStore()).reset();
			Notifier.success(`The ${RESET_LABELS[target]} store was reset.`);
			resetTarget = null;
		} catch (e) {
			Notifier.error(e instanceof Error ? e.message : String(e));
		} finally {
			resetBusy = false;
		}
	}

	async function onDestroyClosed(destroyed: boolean) {
		const target = destroyTarget;
		destroyTarget = null;
		if (!destroyed || target !== 'settings') return;
		// The form still shows what was destroyed, and saving it would bring that back.
		PendingSettingsStore.set(undefined);
		bookFilename = null;
		assetAllocationDefinition = null;
		await loadData();
	}

	// Saved (DB) values for revert comparison
	let savedCurrency = $state<string | undefined>(undefined);
	let savedBookFilename = $state<string | null>(null);
	let savedAssetAllocationDefinition = $state<string | null>(null);
	let savedRootInvestmentAccount = $state<string | undefined>(undefined);
	let savedDateFormat = $state<string>(DATE_FORMAT_DEFAULT);
	let savedShortDateFormat = $state<string>(SHORT_DATE_FORMAT_DEFAULT);
	let savedProxyUrl = $state('');
	let savedProxyKey = $state('');

	// Dirty flags — only meaningful after initial load
	let currencyDirty = $derived(loaded && currency !== savedCurrency);
	let bookFilenameDirty = $derived(loaded && bookFilename !== savedBookFilename);
	let assetAllocationDirty = $derived(
		loaded && assetAllocationDefinition !== savedAssetAllocationDefinition
	);
	let rootInvestmentDirty = $derived(
		loaded && rootInvestmentAccount !== savedRootInvestmentAccount
	);
	let dateFormatDirty = $derived(loaded && dateFormat !== savedDateFormat);
	let shortDateFormatDirty = $derived(loaded && shortDateFormat !== savedShortDateFormat);
	let proxyUrlDirty = $derived(loaded && proxyUrl !== savedProxyUrl);
	let proxyKeyDirty = $derived(loaded && proxyKey !== savedProxyKey);

	// Save form state before navigating away (e.g. to file picker)
	beforeNavigate(() => {
		if (loaded) {
			PendingSettingsStore.set({
				currency,
				bookFilename,
				assetAllocationDefinition,
				rootInvestmentAccount,
				dateFormat,
				shortDateFormat
			});
		}
	});

	onMount(async () => {
		// Handle return from file picker (sets bookFilename / assetAllocationDefinition from URL)
		await handleFilePickerReturn();

		// load data
		await loadData();

		loaded = true;
	});

	async function handleFilePickerReturn() {
		const settingKey = page.url.searchParams.get('settingKey');
		const settingValue = page.url.searchParams.get('settingValue');

		if (!settingKey || !settingValue) {
			return;
		}

		switch (settingKey) {
			case USER_BOOK_FILENAME:
				bookFilename = settingValue;
				break;
			case SettingKeys.assetAllocationDefinition:
				assetAllocationDefinition = settingValue;
				break;
			default:
				console.warn(`Unknown setting key returned from file picker: ${settingKey}`);
				return;
		}

		// Remove params from URL without triggering navigation
		void goto('', { state: {}, shallow: true, replace: true });
	}

	async function loadData() {
		// Restore pending state saved before navigating to file picker
		const pending = get(PendingSettingsStore);

		bookCurrencies = await fullLedgerService.getOperatingCurrencies();

		// Load saved DB values (used for revert comparison and as fallback)
		savedCurrency = (await appService.getDefaultCurrency()) ?? undefined;
		savedBookFilename = (await appService.readBookFilename()) ?? null;
		savedRootInvestmentAccount = (await settings.get<string>(SettingKeys.rootInvestmentAccount)) as
			| string
			| undefined;
		ledgerCacheEnabled =
			(await deviceSettings.get<boolean>(DeviceSettingKeys.ledgerCacheEnabled)) ?? true;
		savedAssetAllocationDefinition =
			(await settings.get<string>(SettingKeys.assetAllocationDefinition)) ?? null;
		savedDateFormat = (await settings.get<string>(SettingKeys.dateFormat)) ?? DATE_FORMAT_DEFAULT;
		savedShortDateFormat =
			(await settings.get<string>(SettingKeys.shortDateFormat)) ?? SHORT_DATE_FORMAT_DEFAULT;

		// Without a saved currency, the book's is offered; Save stores it. Opening the page writes
		// nothing, so that a device does not get settings of its own by itself (see sync).
		if (!savedCurrency && bookCurrencies.length > 0) {
			savedCurrency = bookCurrencies[0];
		}

		// Populate form: pending values take precedence over saved values.
		// URL-param values (set by handleFilePickerReturn above) take precedence over pending.
		currency = pending?.currency ?? savedCurrency;
		if (!bookFilename) bookFilename = pending?.bookFilename ?? savedBookFilename;
		if (!assetAllocationDefinition)
			assetAllocationDefinition =
				pending?.assetAllocationDefinition ?? savedAssetAllocationDefinition;
		rootInvestmentAccount = pending?.rootInvestmentAccount ?? savedRootInvestmentAccount;
		dateFormat = pending?.dateFormat ?? savedDateFormat;
		shortDateFormat = pending?.shortDateFormat ?? savedShortDateFormat;

		notificationsEnabled =
			(await deviceSettings.get<boolean>(DeviceSettingKeys.notificationsEnabled)) ?? false;
		notificationTime =
			(await deviceSettings.get<string>(DeviceSettingKeys.notificationTime)) ??
			NOTIFICATION_TIME_DEFAULT;

		({ url: savedProxyUrl, key: savedProxyKey } = await loadProxySettings());
		proxyUrl = savedProxyUrl;
		proxyKey = savedProxyKey;

		demoActive = await demoDataService.isDemoActive();
		await syncOptions.load();
		keySet = await hasSecurityKey();
	}

	function onSecurityKeyClick() {
		keyDialog = keySet ? 'verify-for-change' : 'set';
	}

	function onSecurityKeyClosed(key: string | undefined) {
		const step = keyDialog;
		keyDialog = null;
		if (!key) return;
		if (step === 'set') {
			keySet = true;
			Notifier.success('Security key set.');
			return;
		}
		if (step === 'verify-for-change') {
			verifiedCurrentKey = key;
			keyDialog = 'new';
		} else if (step === 'new') {
			verifiedCurrentKey = undefined;
			Notifier.success('Security key changed.');
			void convertStorage();
		}
	}

	/** Remote storage is converted by the device that changes the key. */
	async function convertStorage() {
		const problems = await convertToNewKey(await configuredFolders());
		if (problems.length) {
			Notifier.error(
				`Not converted to the new key yet, which the next sync tries again. ${problems.join('; ')}`
			);
		}
	}

	function onEraseDeviceClosed(erased: boolean) {
		showEraseDevice = false;
		if (erased) keySet = false;
	}

	async function onNotificationsToggle() {
		if (!notificationsEnabled) return;
		// Permission must be requested from a user gesture.
		if (!(await requestNotificationPermission())) {
			notificationsEnabled = false;
			Notifier.error('Notification permission was not granted');
		}
	}

	async function onOpfsClick() {
		await goto('/opfs');
	}

	async function onCreateOrEditAA() {
		if (!assetAllocationDefinition) {
			if (!(await fileExists(AA_DEFINITION_FILE))) {
				await saveFile(AA_DEFINITION_FILE, '');
			}
			assetAllocationDefinition = AA_DEFINITION_FILE;
		}
		await goto('/asset-allocation/editor');
	}

	function onLoadDemoClick() {
		if (savedBookFilename && savedBookFilename !== DEMO_BOOK_FILE) {
			showDemoLoadConfirm = true;
			return;
		}
		loadDemoData();
	}

	async function loadDemoData() {
		demoBusy = true;
		try {
			await demoDataService.activateDemoData();
			demoActive = true;
			savedBookFilename = DEMO_BOOK_FILE;
			bookFilename = DEMO_BOOK_FILE;
			savedAssetAllocationDefinition = DEMO_AA_FILE;
			assetAllocationDefinition = DEMO_AA_FILE;
			savedRootInvestmentAccount = DEMO_ROOT_INVESTMENT_ACCOUNT;
			rootInvestmentAccount = DEMO_ROOT_INVESTMENT_ACCOUNT;
			Notifier.success('Demo data loaded');
		} catch (err) {
			Notifier.error('Failed to load demo data: ' + err);
		} finally {
			demoBusy = false;
			showDemoLoadConfirm = false;
		}
	}

	function onRemoveDemoClick() {
		showDemoRemoveConfirm = true;
	}

	async function removeDemoData() {
		demoBusy = true;
		try {
			await demoDataService.removeDemoData();
			demoActive = false;
			if (savedBookFilename === DEMO_BOOK_FILE) {
				savedBookFilename = null;
				bookFilename = null;
			}
			if (savedAssetAllocationDefinition === DEMO_AA_FILE) {
				savedAssetAllocationDefinition = null;
				assetAllocationDefinition = null;
			}
			if (savedRootInvestmentAccount === DEMO_ROOT_INVESTMENT_ACCOUNT) {
				savedRootInvestmentAccount = undefined;
				rootInvestmentAccount = undefined;
			}
			Notifier.success('Demo data removed');
		} catch (err) {
			Notifier.error('Failed to remove demo data: ' + err);
		} finally {
			demoBusy = false;
			showDemoRemoveConfirm = false;
		}
	}

	async function saveSettings() {
		// Only what was changed is written: not the defaults the form shows, and not values a sync
		// may have changed since the page was opened. A currency taken from the book is not saved
		// yet, and saving accepts it.
		if (currency && (currencyDirty || !(await settings.get<string>(SettingKeys.currency)))) {
			await settings.set(SettingKeys.currency, currency);
			DefaultCurrencyStore.set(currency);
		}
		if (rootInvestmentDirty) {
			await settings.set(SettingKeys.rootInvestmentAccount, rootInvestmentAccount);
		}
		await deviceSettings.set(DeviceSettingKeys.ledgerCacheEnabled, ledgerCacheEnabled);
		if (assetAllocationDirty) {
			await settings.set(SettingKeys.assetAllocationDefinition, assetAllocationDefinition);
		}
		if (dateFormatDirty) await settings.set(SettingKeys.dateFormat, dateFormat);
		if (shortDateFormatDirty) await settings.set(SettingKeys.shortDateFormat, shortDateFormat);
		await deviceSettings.set(DeviceSettingKeys.notificationsEnabled, notificationsEnabled);
		await deviceSettings.set(DeviceSettingKeys.notificationTime, notificationTime);
		// A changed time should be able to fire again today.
		await deviceSettings.set(DeviceSettingKeys.notificationLastShown, null);
		scheduleNotificationCheck();

		proxyUrl = proxyUrl.trim();
		proxyKey = proxyKey.trim();
		savedProxyUrl = proxyUrl;
		savedProxyKey = proxyKey;
		await saveProxySettings({ url: proxyUrl, key: proxyKey });
		if (shortDateFormatDirty) ShortDateFormatStore.set(shortDateFormat);
		if (dateFormatDirty) DateFormatStore.set(dateFormat);

		// Save the book filename
		if (bookFilename && bookFilenameDirty) {
			await appService.writeBookFilename(bookFilename);
		}

		// invalidateStorageBackendCache();

		// Clear pending store now that everything is saved
		PendingSettingsStore.set(undefined);

		Notifier.success('Settings saved');

		await goto('/', { replace: true }); // Go to home, replacing Settings in history
	}
</script>

<Toolbar title="Settings">
	{#snippet actions()}
		<HelpButton topic="settings" />
	{/snippet}
	{#snippet menuItems()}
		<ToolbarMenuItem text="OPFS Storage" Icon={BoxIcon} onclick={onOpfsClick} />
		<ToolbarMenuItem text="JSON Editor" Icon={FileBraces} targetNav="/settings/json-editor" />
		<ToolbarMenuItem text="Speech Settings" Icon={MicIcon} targetNav="/tools/voice-entry/config" />
	{/snippet}
</Toolbar>

<main class="mx-auto max-w-2xl space-y-3 p-3 pb-20">
	<!-- ══ App Settings (shared across devices) ═════════════════ -->
	<section class="px-1 pt-1">
		<h2 class="text-lg font-bold">App Settings</h2>
		<p class="text-xs opacity-60">Shared across your devices. Included in exports.</p>
	</section>

	<!-- ── Ledger ──────────────────────────────────────────── -->
	<CashierCardTemplate heading="Ledger" Icon={BookOpenIcon} bodyClass="space-y-3 px-3">
		{#snippet description()}
			<a href="/opfs/import-ledger" class="link">Import Ledger files</a> first, then choose the book
			file below.
		{/snippet}

		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Book file</p>
				<p class="truncate text-xs opacity-60">{bookFilename ?? 'Not set'}</p>
			</div>
			<div class="flex shrink-0 items-center gap-1">
				{#if bookFilenameDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (bookFilename = savedBookFilename)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
				<button
					class="btn btn-primary btn-xs rounded"
					type="button"
					onclick={() => goto(`/opfs/file-picker?returnSetting=${USER_BOOK_FILENAME}`)}
				>
					Select
				</button>
			</div>
		</div>
	</CashierCardTemplate>

	<!-- ── Price Download ───────────────────────────────────────── -->
	<CashierCardTemplate heading="Price Download" Icon={TrendingDownIcon} bodyClass="space-y-2 px-3">
		{#snippet description()}
			Configuration for price downloads. Downloading itself is under Data → Price Download.
		{/snippet}

		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Price Providers</p>
				<p class="text-xs opacity-60">
					Enable providers and map the <code>price</code> tags in your book — use the gear icons on
					the Price Download page.
				</p>
			</div>
			<button
				class="btn btn-primary btn-xs rounded"
				type="button"
				onclick={() => goto('/prices/download')}
			>
				Open
			</button>
		</div>
	</CashierCardTemplate>

	<!-- ── Asset Allocation ────────────────────────────────── -->
	<CashierCardTemplate heading="Asset Allocation" Icon={ChartPieIcon} bodyClass="space-y-3 px-3">
		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Definition file</p>
				<p class="truncate text-xs opacity-60">{assetAllocationDefinition ?? 'Not set'}</p>
			</div>
			<div class="flex shrink-0 items-center gap-1">
				{#if assetAllocationDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (assetAllocationDefinition = savedAssetAllocationDefinition)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
				<button class="btn btn-secondary btn-xs rounded" type="button" onclick={onCreateOrEditAA}>
					{assetAllocationDefinition ? 'Edit' : 'Create'}
				</button>
				<button
					class="btn btn-primary btn-xs rounded"
					type="button"
					onclick={() =>
						goto(`/opfs/file-picker?returnSetting=${SettingKeys.assetAllocationDefinition}`)
					}
				>
					Select
				</button>
			</div>
		</div>

		<div class="flex items-center gap-3">
			<label for="investment-account-root" class="flex-1 text-sm font-medium">
				Investment account root
			</label>
			<div class="flex shrink-0 items-center gap-1">
				<input
					id="investment-account-root"
					class="input input-sm w-44 rounded"
					type="text"
					placeholder="Assets:Investments"
					bind:value={rootInvestmentAccount}
					disabled={!loaded}
				/>
				{#if rootInvestmentDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (rootInvestmentAccount = savedRootInvestmentAccount)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
			</div>
		</div>
	</CashierCardTemplate>

	<!-- ── Investment account defaults ─────────────────────── -->
	<CashierCardTemplate
		heading="Investment account defaults"
		Icon={LandmarkIcon}
		bodyClass="space-y-3 px-3"
	>
		<CommonDefaultsForm />
	</CashierCardTemplate>

	<!-- ── General ─────────────────────────────────────────── -->
	<CashierCardTemplate heading="General" Icon={SlidersHorizontalIcon} bodyClass="space-y-3 px-3">
		<div>
			<div class="flex items-center gap-3">
				<label for="currency" class="flex-1 text-sm font-medium">Main Currency</label>
				<div class="flex shrink-0 items-center gap-1">
					<input
						id="currency"
						class="input input-sm w-28 rounded"
						type="text"
						placeholder="EUR, USD…"
						bind:value={currency}
						disabled={!loaded}
					/>
					{#if currencyDirty}
						<button
							type="button"
							class="btn btn-ghost btn-xs btn-square"
							title="Revert"
							onclick={() => (currency = savedCurrency)}
						>
							<RotateCcw size={14} />
						</button>
					{/if}
				</div>
			</div>
			{#if bookCurrencies.length > 0}
				<p class="mt-1 text-right text-xs opacity-60">Book: {bookCurrencies.join(', ')}</p>
			{/if}
		</div>

		<div class="flex items-center gap-3">
			<label for="date-format" class="flex-1 text-sm font-medium">Long Date Format</label>
			<div class="flex shrink-0 items-center gap-1">
				<select
					id="date-format"
					class="select select-sm w-40 rounded"
					bind:value={dateFormat}
					disabled={!loaded}
				>
					{#each dateFormatOptions as opt}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
				{#if dateFormatDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (dateFormat = savedDateFormat)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
			</div>
		</div>

		<div class="flex items-center gap-3">
			<label for="short-date-format" class="flex-1 text-sm font-medium">Short Date Format</label>
			<div class="flex shrink-0 items-center gap-1">
				<select
					id="short-date-format"
					class="select select-sm w-40 rounded"
					bind:value={shortDateFormat}
					disabled={!loaded}
				>
					{#each shortDateFormatOptions as opt}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
				{#if shortDateFormatDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (shortDateFormat = savedShortDateFormat)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
			</div>
		</div>
	</CashierCardTemplate>

	<!-- ══ Device Settings (this device only) ═══════════════════ -->
	<section id="device-settings" class="scroll-mt-16 px-1 pt-4">
		<h2 class="text-lg font-bold">Device Settings</h2>
		<p class="text-xs opacity-60">Apply only to this device. Not synced.</p>
	</section>

	<!-- ── Security key ─────────────────────────────────────── -->
	<CashierCardTemplate heading="Security Key" Icon={KeyRound} bodyClass="space-y-3 px-3">
		{#snippet description()}
			One key for sensitive operations and encrypted remote storage, later also for saved files. It
			belongs in a password manager: a forgotten key cannot be recovered.
		{/snippet}

		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">{keySet ? 'Set' : 'Not set'}</p>
			</div>
			<button
				type="button"
				class={['btn btn-xs shrink-0 rounded', { 'btn-primary': !keySet }]}
				onclick={onSecurityKeyClick}
			>
				<KeyRound size={14} />
				{keySet ? 'Change' : 'Set key'}
			</button>
		</div>

		{#if keySet}
			<p class="text-xs opacity-60">
				Forgotten it? The key and this device's saved credentials can be erased and set up again.
			</p>
			<button
				type="button"
				class="btn btn-error btn-xs shrink-0 rounded"
				onclick={() => (showEraseDevice = true)}
			>
				<TriangleAlert size={14} /> Erase this device
			</button>
		{/if}
	</CashierCardTemplate>

	<!-- ── Notifications ───────────────────────────────────── -->
	<CashierCardTemplate heading="Notifications" Icon={BellIcon} bodyClass="space-y-3 px-3">
		{#snippet description()}
			Reminds you of scheduled transactions due today. Shown when the app is open or resumed after
			the set time.
		{/snippet}

		<div class="flex items-center gap-3">
			<label for="notifications-enabled" class="flex-1 text-sm font-medium">
				Scheduled transactions
			</label>
			<input
				id="notifications-enabled"
				class="toggle toggle-success shrink-0 bg-transparent bg-none"
				type="checkbox"
				bind:checked={notificationsEnabled}
				onchange={onNotificationsToggle}
				disabled={!loaded}
			/>
		</div>

		<div class="flex items-center gap-3">
			<label for="notification-time" class="flex-1 text-sm font-medium">Notification time</label>
			<input
				id="notification-time"
				class="input input-sm w-28 shrink-0"
				type="time"
				bind:value={notificationTime}
				disabled={!loaded || !notificationsEnabled}
			/>
		</div>
	</CashierCardTemplate>

	<!-- ── Ledger cache ───────────────────────────────────── -->
	<CashierCardTemplate heading="Ledger Cache" Icon={SmartphoneIcon} bodyClass="space-y-3 px-3">
		<div class="flex items-center gap-3">
			<label for="ledger-cache-enabled" class="flex-1 text-sm font-medium">
				Enable ledger cache
			</label>
			<input
				id="ledger-cache-enabled"
				class="toggle toggle-success shrink-0 bg-transparent bg-none"
				type="checkbox"
				bind:checked={ledgerCacheEnabled}
				disabled={!loaded}
			/>
		</div>
	</CashierCardTemplate>

	<!-- ── HTTP Proxy ──────────────────────────────────────── -->
	<CashierCardTemplate heading="HTTP Proxy" Icon={GlobeIcon} bodyClass="space-y-3 px-3">
		{#snippet description()}
			Sources that block browser requests with CORS — some price providers and the Mistral
			transcription API — are fetched through this proxy. Leave the URL empty to use the app's own
			same-origin <code>/api/proxy</code> endpoint. Stored on this device only.
		{/snippet}

		<div class="flex items-center gap-3">
			<label for="proxy-url" class="flex-1 text-sm font-medium">Proxy URL</label>
			<div class="flex shrink-0 items-center gap-1">
				<input
					id="proxy-url"
					class="input input-sm w-52 rounded sm:w-72"
					type="text"
					inputmode="url"
					autocomplete="off"
					placeholder="https://…/api/proxy"
					bind:value={proxyUrl}
					disabled={!loaded}
				/>
				{#if proxyUrlDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (proxyUrl = savedProxyUrl)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
			</div>
		</div>

		<div class="flex items-center gap-3">
			<label for="proxy-api-key" class="flex-1 text-sm font-medium">API key</label>
			<div class="flex shrink-0 items-center gap-1">
				<input
					id="proxy-api-key"
					class="input input-sm w-52 rounded sm:w-72"
					type="password"
					autocomplete="off"
					placeholder="Only when the proxy is protected"
					bind:value={proxyKey}
					disabled={!loaded}
				/>
				{#if proxyKeyDirty}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-square"
						title="Revert"
						onclick={() => (proxyKey = savedProxyKey)}
					>
						<RotateCcw size={14} />
					</button>
				{/if}
			</div>
		</div>
		<p class="text-xs opacity-60">
			The key is sent as the <code>X-Proxy-Key</code> header. It is never synced.
		</p>
	</CashierCardTemplate>

	<!-- ── Sync ────────────────────────────────────────────── -->
	<div id="sync-options" class="scroll-mt-16"></div>
	<CashierCardTemplate heading="Sync" Icon={CloudUploadIcon} bodyClass="space-y-3 px-3">
		{#snippet description()}
			Enable only the options you use. Enabled options appear on the
			<a class="link" href="/sync">Sync page</a>. Stored on this device.
		{/snippet}

		{#each syncOptionRows as row (row.option)}
			<div class="flex items-center gap-3">
				<input
					id="sync-{row.option}"
					class="toggle toggle-success shrink-0 bg-transparent bg-none"
					type="checkbox"
					checked={syncOptions[row.option]}
					onchange={(e) => syncOptions.set(row.option, e.currentTarget.checked)}
					disabled={!loaded}
				/>
				<label for="sync-{row.option}" class="flex-1 text-sm font-medium">{row.label}</label>
				<a
					href={row.configHref}
					class="btn btn-ghost btn-xs rounded {syncOptions[row.option] ? '' : 'invisible'}"
					aria-label="{row.label} settings"
					tabindex={syncOptions[row.option] ? 0 : -1}
				>
					Configure <ChevronRight size={14} />
				</a>
			</div>
		{/each}
	</CashierCardTemplate>

	<!-- ── Demo Data ───────────────────────────────────────── -->
	<CashierCardTemplate heading="Demo Data" Icon={FlaskConicalIcon} bodyClass="space-y-3 px-3">
		{#snippet description()}
			A sample book (transactions, accounts, asset allocation target) to explore Cashier without
			your own data. Demo files live under <code>{DEMO_DIR}/</code> and are read-only — your own
			entries always go to the device transaction store.
		{/snippet}

		<div class="flex items-center gap-3">
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Demo data</p>
				<p class="text-xs opacity-60">{demoActive ? 'Active' : 'Not loaded'}</p>
			</div>
			<div class="flex shrink-0 items-center gap-1">
				{#if demoActive}
					<button
						class="btn btn-error btn-xs rounded"
						type="button"
						onclick={onRemoveDemoClick}
						disabled={demoBusy}
					>
						Remove
					</button>
				{:else}
					<button
						class="btn btn-primary btn-xs rounded"
						type="button"
						onclick={onLoadDemoClick}
						disabled={demoBusy}
					>
						Load demo data
					</button>
				{/if}
			</div>
		</div>
	</CashierCardTemplate>

	<!-- ── Reset stores ────────────────────────────────────── -->
	<CashierCardTemplate heading="Reset Stores" Icon={RotateCcw} bodyClass="space-y-3 px-3">
		{#snippet description()}
			Deleted records leave small traces in the store, which sync to other devices. Once a store is
			empty (after archiving its records), reset it to start clean. Other devices follow the next
			time they sync; records they created in the meantime are kept.
		{/snippet}

		{#each STORE_ROWS as row (row.target)}
			<div class="flex items-center gap-3">
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium">{row.label}</p>
					<p class="text-xs opacity-60">
						{#if storeStats[row.target]}
							{storeStats[row.target]!.records} records ·
							{formatBytes(storeStats[row.target]!.bytes)}
						{:else}
							Not set up on this device
						{/if}
					</p>
				</div>
				<button
					class="btn btn-error btn-xs shrink-0 rounded"
					type="button"
					onclick={() => onResetClick(row.target)}
				>
					Reset
				</button>
			</div>
		{/each}
	</CashierCardTemplate>

	<!-- ── Destroy stores ──────────────────────────────────── -->
	<div class="border-error rounded-box border-2">
		<CashierCardTemplate
			heading="Destroy Stores"
			Icon={TriangleAlert}
			headerClass="bg-error text-error-content"
			bodyClass="space-y-3 px-3"
		>
			{#snippet description()}
				Deletes a store's records and history <strong>on this device only</strong>, to start over
				from sync or a backup.
			{/snippet}

			{#each DESTROY_ROWS as row (row.target)}
				<div class="flex items-center gap-3">
					<p class="min-w-0 flex-1 text-sm font-medium">{row.label}</p>
					<button
						class="btn btn-error btn-xs shrink-0 rounded"
						type="button"
						aria-label="Destroy {row.label.toLowerCase()}"
						disabled={row.target !== 'settings' && !storeStats[row.target]}
						onclick={() => (destroyTarget = row.target)}
					>
						<TriangleAlert size={14} /> Destroy
					</button>
				</div>
			{/each}
		</CashierCardTemplate>
	</div>

	<Fab Icon={Check} onclick={saveSettings} disabled={!loaded} />

	{#if destroyTarget}
		<DestroyStoreDialog target={destroyTarget} onclose={onDestroyClosed} />
	{/if}

	{#if keyDialog === 'set'}
		<SecurityKeyDialog purpose="protect sensitive operations" onclose={onSecurityKeyClosed} />
	{:else if keyDialog === 'verify-for-change'}
		<SecurityKeyDialog purpose="change the security key" onclose={onSecurityKeyClosed} />
	{:else if keyDialog === 'new'}
		<SecurityKeyDialog
			purpose="change the security key"
			requireNew
			currentKey={verifiedCurrentKey}
			onclose={onSecurityKeyClosed}
		/>
	{/if}

	{#if showEraseDevice}
		<EraseDeviceDialog onclose={onEraseDeviceClosed} />
	{/if}

	<!-- Reset Store Confirmation Modal -->
	{#if resetTarget}
		<div class="modal modal-open">
			<div class="modal-box">
				<h3 class="text-lg font-bold">Reset the {RESET_LABELS[resetTarget]} store?</h3>
				<p>
					The store is empty. Resetting it discards its history on this device and, when the other
					devices sync, on theirs too. Make sure all your devices have synced first: what another
					device created and has not uploaded yet is kept, but an edit it made to a record that was
					deleted here is lost. With S3 or WebDAV sync this also happens by itself, after a sync,
					once every trusted device has applied the deletions.
				</p>
				<div class="modal-action">
					<button class="btn" onclick={() => (resetTarget = null)} disabled={resetBusy}>
						Cancel
					</button>
					<button class="btn btn-error" onclick={resetStore} disabled={resetBusy}>
						{resetBusy ? 'Resetting...' : 'Reset'}
					</button>
				</div>
			</div>
		</div>
	{/if}

	<!-- Load Demo Data Confirmation Modal -->
	{#if showDemoLoadConfirm}
		<div class="modal modal-open">
			<div class="modal-box">
				<h3 class="text-lg font-bold">Replace book with demo data?</h3>
				<p>
					This links your book file to the bundled demo book (<code>{DEMO_BOOK_FILE}</code>),
					instead of <code>{savedBookFilename}</code>. Your existing files are not deleted and can
					be re-selected afterwards.
				</p>
				<div class="modal-action">
					<button class="btn" onclick={() => (showDemoLoadConfirm = false)} disabled={demoBusy}>
						Cancel
					</button>
					<button class="btn btn-primary" onclick={loadDemoData} disabled={demoBusy}>
						{demoBusy ? 'Loading...' : 'Load Demo Data'}
					</button>
				</div>
			</div>
		</div>
	{/if}

	<!-- Remove Demo Data Confirmation Modal -->
	{#if showDemoRemoveConfirm}
		<div class="modal modal-open">
			<div class="modal-box">
				<h3 class="text-lg font-bold">Remove demo data?</h3>
				<p>Deletes <code>{DEMO_DIR}/</code> and unlinks it from your book settings.</p>
				<div class="modal-action">
					<button class="btn" onclick={() => (showDemoRemoveConfirm = false)} disabled={demoBusy}>
						Cancel
					</button>
					<button class="btn btn-error" onclick={removeDemoData} disabled={demoBusy}>
						{demoBusy ? 'Removing...' : 'Remove'}
					</button>
				</div>
			</div>
		</div>
	{/if}
</main>
