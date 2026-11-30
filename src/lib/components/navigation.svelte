<script lang="ts">
	import { desktopNavVisible, drawerState } from '#lib/data/mainStore';
	import { page } from '$app/state';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import { syncOptions } from '#lib/services/syncOptions.svelte';
	import { onMount } from 'svelte';

	onMount(() => {
		syncOptions.load();
	});
	// Icons
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import ChartLineIcon from '@lucide/svelte/icons/chart-line';
	import ChartPieIcon from '@lucide/svelte/icons/chart-pie';
	import DatabaseIcon from '@lucide/svelte/icons/database';
	import DatabaseBackupIcon from '@lucide/svelte/icons/database-backup';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import MonitorSmartphoneIcon from '@lucide/svelte/icons/monitor-smartphone';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import CircleQuestionMarkIcon from '@lucide/svelte/icons/circle-question-mark';
	import HouseIcon from '@lucide/svelte/icons/house';
	import InfoIcon from '@lucide/svelte/icons/info';
	import LandmarkIcon from '@lucide/svelte/icons/landmark';
	import ScrollIcon from '@lucide/svelte/icons/scroll';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import ContainerIcon from '@lucide/svelte/icons/container';
	import FolderOpenIcon from '@lucide/svelte/icons/folder-open';
	import FolderInputIcon from '@lucide/svelte/icons/folder-input';
	import FileSpreadsheetIcon from '@lucide/svelte/icons/file-spreadsheet';
	import FolderOutputIcon from '@lucide/svelte/icons/folder-output';
	import ChartNoAxesCombinedIcon from '@lucide/svelte/icons/chart-no-axes-combined';
	import HardDriveIcon from '@lucide/svelte/icons/hard-drive';
	import CalculatorIcon from '@lucide/svelte/icons/calculator';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import CoinsIcon from '@lucide/svelte/icons/coins';
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up';
	import ListTreeIcon from '@lucide/svelte/icons/list-tree';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import PiggyBankIcon from '@lucide/svelte/icons/piggy-bank';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import CloudUploadIcon from '@lucide/svelte/icons/cloud-upload';
	import ArrowLeftRightIcon from '@lucide/svelte/icons/arrow-left-right';
	import FilePlusIcon from '@lucide/svelte/icons/file-plus';
	import SquareTerminalIcon from '@lucide/svelte/icons/square-terminal';
	import SearchIcon from '@lucide/svelte/icons/search';
	import PinIcon from '@lucide/svelte/icons/pin';
	import PinOffIcon from '@lucide/svelte/icons/pin-off';
	import FileChartColumnIcon from '@lucide/svelte/icons/file-chart-column';
	import CloudIcon from '@lucide/svelte/icons/cloud';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import TrendingDownIcon from '@lucide/svelte/icons/trending-down';
	import TagIcon from '@lucide/svelte/icons/tag';

	function closeDrawer(): void {
		// the new drawer
		drawerState.update((state) => false);
	}

	function togglePin(): void {
		if ($desktopNavVisible) {
			// unpinning: also close the mobile overlay checkbox so the nav
			// collapses fully instead of reappearing as an open overlay.
			desktopNavVisible.set(false);
			drawerState.set(false);
		} else {
			desktopNavVisible.set(true);
		}
	}
</script>

<div class="bg-base-200 flex h-screen flex-col">
	<div class="bg-primary relative w-full p-4">
		{#if peerConnection.presence.isInRoom}
			<a
				href="/sync/peer"
				class="btn btn-circle btn-ghost btn-xs absolute top-2 left-2 border border-white/20 bg-white/10 backdrop-blur-sm"
				title="Connected to peer sync room"
				aria-label="Connected to peer sync room"
			>
				<span
					class="block h-2 w-2 rounded-full bg-green-400 shadow-[0_0_5px_1px_rgba(74,222,128,0.85)]"
				></span>
			</a>
		{/if}
		<button
			class="btn btn-square btn-ghost absolute top-2 right-2 hidden rounded border-0 lg:inline-flex"
			onclick={togglePin}
			title={$desktopNavVisible ? 'Unpin sidebar' : 'Pin sidebar'}
			aria-label={$desktopNavVisible ? 'Unpin sidebar' : 'Pin sidebar'}
		>
			{#if $desktopNavVisible}
				<PinOffIcon size={20} />
			{:else}
				<PinIcon size={20} />
			{/if}
		</button>
		<div class="flex w-full items-center justify-center">
			<img src="/icons/icon-192.png" class="w-1/3 lg:w-1/2" alt="logo" />
		</div>
		<div class="pt-2 text-center">
			<p><SectionTitle class="text-xl">Cashier</SectionTitle></p>
		</div>
	</div>

	<div class="flex-1 overflow-y-auto">
		<ul class="menu menu-lg w-full">
			<li>
				<a
					href="/"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<HouseIcon />
					<span>Home</span>
				</a>
			</li>
			<li>
				<a
					href="/accounts/groups"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/accounts/groups'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<LandmarkIcon />
					<span>My Accounts</span>
				</a>
			</li>
			<li>
				<a
					href="/journal"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/journal'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<ScrollIcon />
					<span>Device Journal</span>
				</a>
			</li>
			<li>
				<a
					href="/search"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/search'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<SearchIcon />
					<span>Search</span>
				</a>
			</li>
		</ul>

		<div class="divider divider-primary m-1"></div>

		<ul class="menu menu-lg w-full">
			<li>
				<details>
					<summary class="flex w-full items-center gap-2 py-2 text-lg font-medium">
						<ChartNoAxesCombinedIcon size={22} />
						<span>Analysis</span>
						<span class="flex-1"></span>
					</summary>
					<ul>
						<li>
							<a
								href="/budget"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/budget'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<PiggyBankIcon />
								<span>Budget</span>
							</a>
						</li>
						<li>
							<a
								href="/accounts/tree"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/accounts/tree'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ListTreeIcon />
								<span>Account Tree</span>
							</a>
						</li>
						<li>
							<a
								href="/scheduled-xacts/calendar"
								class="flex w-full items-center gap-2 py-2"
								onclick={closeDrawer}
							>
								<CalendarIcon />
								<span>Calendar</span>
							</a>
						</li>
						<li>
							<a
								href="/asset-allocation"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/asset-allocation'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ChartPieIcon />
								<span>Asset Allocation</span>
							</a>
						</li>
						<li>
							<a
								href="/securities"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/securities'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<TrendingUpIcon />
								<span>Securities</span>
							</a>
						</li>
					</ul>
				</details>
			</li>
			<li>
				<a
					href="/reports"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/reports'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<FileChartColumnIcon />
					<span>Reports</span>
				</a>
			</li>
			<li>
				<details>
					<summary class="flex w-full items-center gap-2 py-2 text-lg font-medium">
						<ScrollIcon size={22} />
						<span>Ledger</span>
						<span class="flex-1"></span>
					</summary>
					<ul>
						<li>
							<a
								href="/tx"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/tx'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FilePlusIcon />
								<span>New Transaction</span>
							</a>
						</li>
						<li>
							<a
								href="/scheduled-xacts"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/scheduled-xacts'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<CalendarClockIcon />
								<span>Scheduled Transactions</span>
							</a>
						</li>
						<li>
							<a
								href="/accounts"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/accounts'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<LandmarkIcon />
								<span>Accounts</span>
							</a>
						</li>
						<li>
							<a
								href="/accounts/reconcile"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/accounts/reconcile'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ListChecksIcon />
								<span>Reconcile</span>
							</a>
						</li>
						<li>
							<a
								href="/payees"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/payees'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<UsersRoundIcon />
								<span>Payees</span>
							</a>
						</li>
						<li>
							<a
								href="/commodities"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/commodities'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<CoinsIcon />
								<span>Commodities</span>
							</a>
						</li>
						<li>
							<a
								href="/ledger/journal"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/ledger/journal'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ListTreeIcon />
								<span>Full Journal</span>
							</a>
						</li>
						<li>
							<a
								href="/ledger/prices"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/ledger/prices'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<TagIcon />
								<span>Prices</span>
							</a>
						</li>
					</ul>
				</details>
			</li>
			<li>
				<details>
					<summary class="flex w-full items-center gap-2 py-2 text-lg font-medium">
						<HardDriveIcon size={22} />
						<span>Data</span>
						<span class="flex-1"></span>
					</summary>
					<ul>
						<li>
							<a
								href="/opfs/import-ledger"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/opfs/import-ledger'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FolderInputIcon />
								<span>Ledger Import</span>
							</a>
						</li>
						<li>
							<a
								href="/opfs/export-ledger"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/opfs/export-ledger'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FolderOutputIcon />
								<span>Ledger Export</span>
							</a>
						</li>
						<!-- <li>
							<a
								href="/opfs/sync"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/opfs/sync'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ArrowLeftRightIcon />
								<span>Sync</span>
							</a>
						</li> -->
						<li>
							<a
								href="/importers"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/importers'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FileSpreadsheetIcon />
								<span>Importers</span>
							</a>
						</li>
						<li>
							<a
								href="/opfs"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/opfs'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FolderOpenIcon />
								<span>File Storage</span>
							</a>
						</li>
						<li>
							<a
								href="/prices/download"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/prices/download'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<TrendingDownIcon />
								<span>Price Download</span>
							</a>
						</li>
						<!-- <li>
							<a
								href="/sync/beancount"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync/beancount'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ArrowLeftRightIcon />
								<span>Beancount Sync</span>
							</a>
						</li> -->
					</ul>
				</details>
			</li>
			<li>
				<details>
					<summary class="flex w-full items-center gap-2 py-2 text-lg font-medium">
						<CloudUploadIcon size={22} />
						<span>Backup &amp; Sync</span>
						<span class="flex-1"></span>
					</summary>
					<ul>
						<!-- The hub links to each channel's page (WebDAV, S3, peer) and to Beancount file sync. -->
						<li>
							<a
								href="/sync"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ArrowLeftRightIcon />
								<span>Sync</span>
							</a>
						</li>
						<li>
							<a
								href="/sync/backup-file"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/sync/backup-file'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<DatabaseIcon />
								<span>Backup</span>
							</a>
						</li>
						<li>
							<a
								href="/sync/restore"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync/restore'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<DatabaseBackupIcon />
								<span>Restore</span>
							</a>
						</li>
						<li>
							<a
								href="/sync/devices"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync/devices'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<MonitorSmartphoneIcon />
								<span>Devices</span>
							</a>
						</li>
						<li>
							<a
								href="/sync/history"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync/history'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<HistoryIcon />
								<span>History</span>
							</a>
						</li>
						{#if syncOptions.webdav}
							<li>
								<a
									href="/util/webdav-explorer"
									class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
									'/util/webdav-explorer'
										? 'active bg-secondary text-secondary-content'
										: ''}"
									onclick={closeDrawer}
								>
									<CloudIcon />
									<span>WebDAV Explorer</span>
								</a>
							</li>
						{/if}
						{#if syncOptions.s3}
							<li>
								<a
									href="/util/s3-explorer"
									class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
									'/util/s3-explorer'
										? 'active bg-secondary text-secondary-content'
										: ''}"
									onclick={closeDrawer}
								>
									<CloudIcon />
									<span>S3 Explorer</span>
								</a>
							</li>
						{/if}
					</ul>
				</details>
			</li>
			<li>
				<details>
					<summary class="flex w-full items-center gap-2 py-2 text-lg font-medium">
						<WrenchIcon size={22} />
						<span>Utilities</span>
						<span class="flex-1"></span>
					</summary>
					<ul>
						<li>
							<a
								href="/util/cache"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/util/cache'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ContainerIcon />
								<span>Cache</span>
							</a>
						</li>
						<li>
							<a
								href="/calculator"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/calculator'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<CalculatorIcon />
								<span>Calculator</span>
							</a>
						</li>
						<li>
							<a
								href="/currency-converter"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/currency-converter'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<CoinsIcon />
								<span>Currency Converter</span>
							</a>
						</li>
						<li>
							<a
								href="/util/validation"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/util/validation'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<ShieldCheckIcon />
								<span>Validation</span>
							</a>
						</li>
						<li>
							<a
								href="/import-ledger-xact"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/import-ledger-xact'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FolderInputIcon />
								<span>Import Transactions</span>
							</a>
						</li>
						<li>
							<a
								href="/share-target"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/share-target'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<FileTextIcon />
								<span>Distribution Statements</span>
							</a>
						</li>
						<li>
							<a
								href="/util/quick-query-cli"
								class="flex w-full items-center gap-2 py-2 {page.url.pathname ===
								'/util/quick-query-cli'
									? 'active bg-secondary text-secondary-content'
									: ''}"
								onclick={closeDrawer}
							>
								<SquareTerminalIcon />
								<span>Quick Query</span>
							</a>
						</li>
					</ul>
				</details>
			</li>
			<!-- <li>
				<a
					href="/sync/peer"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/sync/peer'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<RefreshCw />
					<span>Peer Sync</span>
				</a>
			</li> -->
		</ul>

		<div class="divider divider-primary m-1"></div>

		<ul class="menu menu-lg w-full">
			<li>
				<a
					href="/help"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/help'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<CircleQuestionMarkIcon />
					<span>Help</span>
				</a>
			</li>
			<li>
				<a
					href="/about"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/about'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<InfoIcon />
					<span>About</span>
				</a>
			</li>
			<li>
				<a
					href="/settings"
					class="flex w-full items-center gap-2 py-2 {page.url.pathname === '/settings'
						? 'active bg-secondary text-secondary-content'
						: ''}"
					onclick={closeDrawer}
				>
					<SettingsIcon />
					<span>Settings</span>
				</a>
			</li>
		</ul>
	</div>
</div>
