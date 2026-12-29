<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import JournalXactRow from '#lib/components/JournalXactRow.svelte';
	import { Xact, Posting } from '#lib/data/model';
	import { xact as xactStore, xactId } from '#lib/data/mainStore';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { parseEntitySearchTerms } from '#lib/utils/entitySearch';
	import { cloneFetchQuery, resolveClonePostings, buildClone } from '#lib/utils/xactClone';
	import Notifier from '#lib/utils/notifier';
	import { buildLooseTransactionConditions } from '#lib/services/entitySearchService';
	import { resolveAgainstLedger } from '#lib/services/entityResolutionService';
	import { applyAlternative } from '#lib/utils/entityResolution';
	import { getVoiceMode, setVoiceMode } from '#lib/services/speechService';
	import VoiceInputButton from '#lib/components/VoiceInputButton.svelte';
	import {
		type ParseResult,
		type ResolvableField,
		parseTranscript,
		buildTransaction,
		refineFromMatches
	} from '#lib/utils/nlpEntry';
	import CodeIcon from '@lucide/svelte/icons/code';
	import MicIcon from '@lucide/svelte/icons/mic';
	import MicOffIcon from '@lucide/svelte/icons/mic-off';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import FilePlusIcon from '@lucide/svelte/icons/file-plus';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import HelpButton from '#lib/help/HelpButton.svelte';

	Notifier.init();

	function focusOnMount(el: HTMLElement) {
		el.focus();
	}

	const NLP_EXAMPLES = [
		"10 euros for tickets at Brumby's",
		'Paid 25 euros at Starbucks',
		'Received 500 euros salary',
		'Transferred 100 euros from checking to savings'
	];

	async function onBlankXact() {
		xactStore.set(Xact.create());
		xactId.set(undefined);
		await goto('/tx', { replace: true });
	}

	async function onNote() {
		await goto('/note');
	}

	async function onBuy() {
		// Replace quick-entry in history so Back after save skips both it and the form.
		await goto('/tx/buy', { replace: true });
	}

	const MAX_RESULTS = 10;
	const ID_FETCH_CAP = 150;
	const MIN_QUERY_LENGTH = 2;

	let searchText = $state('');
	let isLoading = $state(false);
	let isSelecting = $state(false);
	let templates = $state<Xact[]>([]);
	let visibleResultsCount = $state(MAX_RESULTS);
	let hasSearched = $state(false);
	let error = $state<string | null>(null);
	const visibleTemplates = $derived(templates.slice(0, visibleResultsCount));

	function showMoreResults() {
		visibleResultsCount += MAX_RESULTS;
	}

	let parseResult = $state<ParseResult | null>(null);
	let nlpXact = $state<Xact | null>(null);
	/** The book's operating currency, assumed when the phrase names none. */
	let defaultCurrency = $state('EUR');

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let lastQuery = $state('');
	let queryDialog: HTMLDialogElement | undefined;
	let copySuccess = $state(false);

	let searchRequestId = 0;

	let parseRequestId = 0;

	/**
	 * Parses the phrase, resolves payee/accounts against the ledger (payee history, account
	 * names), then lets the search results refine whatever is still unresolved.
	 */
	async function runParse() {
		const requestId = ++parseRequestId;
		const text = searchText.trim();
		if (text.length < MIN_QUERY_LENGTH) {
			parseResult = null;
			nlpXact = null;
			return;
		}
		const result = parseTranscript(text, { defaultCurrency });
		await resolveAgainstLedger(result, text);
		if (requestId !== parseRequestId) return;
		refineFromMatches(result, templates);
		parseResult = result;
		nlpXact = buildTransaction(result, { defaultCurrency });
	}

	const RESOLVABLE_FIELDS: Array<{ field: ResolvableField; label: string }> = [
		{ field: 'payee', label: 'Payee' },
		{ field: 'toAccount', label: 'Account' },
		{ field: 'fromAccount', label: 'Paid with' }
	];

	function chooseAlternative(field: ResolvableField, value: string) {
		if (!parseResult) return;
		applyAlternative(parseResult, field, value);
		nlpXact = buildTransaction(parseResult, { defaultCurrency });
	}

	// --- Voice mode ---

	let voiceMode = $state(false);
	let voiceInterim = $state('');
	let voiceError = $state('');
	let voiceSetupNotice = $state('');

	function toggleVoiceMode() {
		voiceMode = !voiceMode;
		voiceError = '';
		voiceInterim = '';
		void setVoiceMode(voiceMode);
	}

	function onVoiceTranscript(text: string) {
		voiceInterim = '';
		searchText = text;
		void runSearchAndParse();
	}

	// Runs the loose multi-term search, then refines the NLP suggestion from its results
	// (frequency-ranked best match) — sequenced so refinement always sees the current results.
	async function runSearchAndParse() {
		const requestId = ++searchRequestId;
		await runSearch();
		if (requestId !== searchRequestId) return;
		await runParse();
	}

	function useExample(phrase: string) {
		searchText = phrase;
		void runSearchAndParse();
	}

	function selectNlpXact(template: Xact) {
		isSelecting = true;
		try {
			const clone = new Xact();
			clone.date = template.date ?? new Date().toISOString().substring(0, 10);
			clone.payee = template.payee ?? '';
			clone.note = template.note ?? '';
			clone.flag = template.flag ?? '*';
			clone.postings = template.postings.map((p) => {
				const posting = new Posting();
				posting.account = p.account;
				posting.currency = p.currency;
				posting.amount = p.amount;
				return posting;
			});

			xactStore.set(clone);
			xactId.set(undefined);
			// Replace quick-entry in history so a later history.back() from /tx
			// (after save) skips it and lands on whatever came before.
			goto('/tx', { replace: true });
		} finally {
			isSelecting = false;
		}
	}

	function onInput() {
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			void runSearchAndParse();
		}, 400);
	}

	/**
	 * Reads the book's operating currency so a bare "50 at billa" lands in the right commodity.
	 * Best-effort: with no book loaded (or a ledger error) the parser's EUR default stands.
	 */
	onMount(async () => {
		voiceMode = await getVoiceMode().catch(() => false);
		try {
			const currencies = await fullLedgerService.getOperatingCurrencies();
			if (currencies[0]) defaultCurrency = currencies[0];
		} catch {
			// No book yet — keep the default.
		}
	});

	/** Genuine query errors only: ledger-wide validation errors (which carry a
	 *  source file, e.g. an unrelated account never opened) ride along in every
	 *  query result and must not abort the search — same convention as
	 *  loadAccount in accountsService. */
	function fatalErrors(errors: unknown[]): Array<{ message: string }> {
		return (errors ?? []).filter((e) => !(e as { file?: unknown } | null)?.file) as Array<{
			message: string;
		}>;
	}

	/** Runs a single "any posting/payee/narration in this transaction satisfies `clause`" query,
	 *  returning its matching transaction ids in date-descending row order (deduped). */
	async function idsMatchingClause(clause: string): Promise<number[]> {
		const query = `SELECT id WHERE ${clause} ORDER BY date DESC`;
		const result = await fullLedgerService.query(query);
		const fatal = fatalErrors(result.errors ?? []);
		if (fatal.length) {
			throw new Error(fatal[0].message);
		}
		const idIdx = (result.columns ?? []).indexOf('id');
		if (idIdx === -1) return [];

		const seen = new Set<number>();
		const ids: number[] = [];
		for (const row of (result.rows ?? []) as unknown[][]) {
			const id = Number(row[idIdx]);
			if (Number.isNaN(id) || seen.has(id)) continue;
			seen.add(id);
			ids.push(id);
		}
		return ids;
	}

	/**
	 * Finds transactions matching every term/filter clause. Each clause is queried
	 * independently and the id sets are intersected in JS, rather than ANDing every clause
	 * into one flattened WHERE — a single posting row only carries one `account` value, so a
	 * flattened AND can never match a transaction where different terms hit different postings
	 * (e.g. "n26 hiking" naming the asset account in one posting and the expense account in
	 * another). Capped at ID_FETCH_CAP, taking the first clause's date-descending order as the
	 * base ordering since intersection doesn't otherwise preserve one.
	 */
	async function findMatchingIds(text: string): Promise<number[]> {
		const terms = parseEntitySearchTerms(text);
		const categories = terms.map((t) => t.category);
		const clauses = buildLooseTransactionConditions(terms, categories);
		if (clauses.length === 0) return [];

		const idSets = await Promise.all(clauses.map((clause) => idsMatchingClause(clause)));
		const [base, ...rest] = idSets;
		const restSets = rest.map((ids) => new Set(ids));

		const result: number[] = [];
		for (const id of base) {
			if (restSets.every((set) => set.has(id))) {
				result.push(id);
				if (result.length >= ID_FETCH_CAP) break;
			}
		}
		return result;
	}

	async function runSearch() {
		const text = searchText.trim();
		if (text.length < 2) {
			templates = [];
			hasSearched = false;
			return;
		}

		isLoading = true;
		error = null;
		visibleResultsCount = MAX_RESULTS;
		await tick();

		try {
			const ids = await findMatchingIds(text);
			lastQuery = `(one SELECT id query per term, intersected — see findMatchingIds)`;
			if (ids.length === 0) {
				templates = [];
			} else {
				// Fetch every posting for those exact transactions, unfiltered by the original
				// clauses, so siblings that didn't themselves match a term still show up.
				const detailQuery =
					`SELECT id, date, payee, narration, flag, account, number, currency` +
					` WHERE id IN (${ids.join(', ')})` +
					` ORDER BY date DESC`;
				lastQuery = detailQuery;
				const detailResult = await fullLedgerService.query(detailQuery);
				const fatal = fatalErrors(detailResult.errors ?? []);
				if (fatal.length > 0) {
					error = fatal[0].message;
					templates = [];
				} else {
					templates = buildTemplates(
						detailResult.columns ?? [],
						(detailResult.rows ?? []) as unknown[][]
					);
				}
			}
			hasSearched = true;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			templates = [];
		} finally {
			isLoading = false;
		}
	}

	function buildTemplates(columns: string[], rows: unknown[][]): Xact[] {
		if (!rows.length || !columns.length) return [];

		const idIdx = columns.indexOf('id');
		const dateIdx = columns.indexOf('date');
		const payeeIdx = columns.indexOf('payee');
		const narrationIdx = columns.indexOf('narration');
		const flagIdx = columns.indexOf('flag');
		const accountIdx = columns.indexOf('account');
		const numberIdx = columns.indexOf('number');
		const currencyIdx = columns.indexOf('currency');

		// Group raw rows into full transactions by id (every posting, not just matching ones)
		const txKeyOrder: string[] = [];
		const txMap = new Map<
			string,
			{
				id: number;
				date: string;
				payee: string;
				narration: string;
				flag: string;
				accounts: string[];
				postings: Posting[];
			}
		>();

		for (const row of rows) {
			const id = String(row[idIdx] ?? '');
			const date = String(row[dateIdx] ?? '');
			const payee = String(row[payeeIdx] ?? '');
			const narration = String(row[narrationIdx] ?? '');
			const flag = String(row[flagIdx] ?? '');
			const account = String(row[accountIdx] ?? '');
			const numVal = row[numberIdx];
			const currency = String(row[currencyIdx] ?? '');

			if (!txMap.has(id)) {
				txMap.set(id, { id: Number(id), date, payee, narration, flag, accounts: [], postings: [] });
				txKeyOrder.push(id);
			}

			const tx = txMap.get(id)!;
			const posting = new Posting();
			posting.account = account;
			posting.amount = typeof numVal === 'number' ? numVal : parseFloat(String(numVal));
			posting.currency = currency;
			tx.postings.push(posting);
			tx.accounts.push(account);
		}

		// Deduplicate recurring transactions (same payee/narration/account-shape) down to
		// their most-recent occurrence.
		const seen = new Set<string>();
		const result: Xact[] = [];

		for (const id of txKeyOrder) {
			const tx = txMap.get(id)!;
			const fingerprint = `${tx.payee}\0${tx.narration}\0${[...tx.accounts].sort().join('\0')}`;
			if (seen.has(fingerprint)) continue;
			seen.add(fingerprint);

			const xact = new Xact();
			xact.id = tx.id;
			xact.date = tx.date;
			xact.payee = tx.payee;
			xact.note = tx.narration;
			if (tx.flag) xact.flag = tx.flag;
			xact.postings = tx.postings;
			result.push(xact);
		}

		return result;
	}

	async function copyQuery() {
		await navigator.clipboard.writeText(lastQuery);
		copySuccess = true;
		setTimeout(() => (copySuccess = false), 2000);
	}

	async function selectTemplate(template: Xact) {
		isSelecting = true;
		try {
			// Fetch ALL postings for this exact transaction by id, with the price/cost
			// annotation columns, in source order. date/payee/narration alone aren't
			// unique — same-day transactions with a generic narration (e.g. "Transfer")
			// would otherwise merge postings from multiple transactions.
			let result = null;
			if (template.id !== undefined) {
				try {
					result = await fullLedgerService.query(cloneFetchQuery(template.id));
				} catch (e) {
					// A rejected fetch (e.g. worker error) falls back to the
					// search-result postings, with the warning below.
					console.warn(`Clone fetch failed: ${e instanceof Error ? e.message : e}`);
				}
			}

			const { postings, usedFallback } = resolveClonePostings(result, template.postings);
			const clone = buildClone(template, postings, new Date().toISOString().substring(0, 10));
			if (usedFallback) {
				Notifier.warning('Cloned from search results — price/cost annotations may be missing');
			}

			xactStore.set(clone);
			xactId.set(undefined);
			// Replace quick-entry in history so a later history.back() from /tx
			// (after save) skips it and lands on whatever came before.
			goto('/tx', { replace: true });
		} finally {
			isSelecting = false;
		}
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Quick Entry">
		{#snippet actions()}
			<HelpButton topic="quick-entry" />
		{/snippet}
		{#snippet menuItems()}
			<ToolbarMenuItem
				text={voiceMode ? 'Voice mode: on' : 'Voice mode: off'}
				Icon={voiceMode ? MicIcon : MicOffIcon}
				onclick={toggleVoiceMode}
			/>
			<ToolbarMenuItem
				text="Speech settings"
				Icon={SettingsIcon}
				targetNav="/tools/voice-entry/config"
			/>
			<ToolbarMenuItem text="Show Query" Icon={CodeIcon} onclick={() => queryDialog?.showModal()} />
		{/snippet}
	</Toolbar>

	<section class="flex flex-1 touch-pan-y flex-col gap-3 overflow-y-auto p-3">
		<!-- Entry input -->
		<div class="mx-auto flex w-11/12 max-w-2xl items-center gap-2">
			<input
				class="input border-primary bg-primary/5 min-w-0 flex-1 rounded-full border-2 shadow-none focus:outline-none"
				type="search"
				placeholder="e.g. 10 euros for Decathlon, t-shirt"
				{@attach focusOnMount}
				bind:value={searchText}
				oninput={onInput}
			/>
			{#if voiceMode}
				<VoiceInputButton
					onTranscript={onVoiceTranscript}
					bind:interim={voiceInterim}
					bind:error={voiceError}
					bind:setupNotice={voiceSetupNotice}
				/>
			{/if}
		</div>
		{#if voiceMode && voiceSetupNotice}
			<div class="alert alert-warning mx-auto w-11/12 max-w-2xl text-sm">
				<span>{voiceSetupNotice}</span>
				{#if voiceSetupNotice.includes('proxy key')}
					<a class="btn btn-sm" href="/settings#device-settings">Open Settings</a>
				{:else}
					<a class="btn btn-sm" href="/tools/voice-entry/config">Open Speech settings</a>
				{/if}
			</div>
		{/if}
		{#if voiceMode && voiceInterim}
			<p class="mx-auto w-11/12 max-w-2xl text-sm italic opacity-50">{voiceInterim}</p>
		{/if}
		{#if voiceMode && voiceError}
			<div class="alert alert-error mx-auto w-11/12 max-w-2xl text-sm">{voiceError}</div>
		{/if}

		{#if searchText.trim().length < MIN_QUERY_LENGTH}
			<!-- Instructions -->
			<div class="card bg-base-200 shadow">
				<div class="card-body gap-2 p-4">
					<p class="text-sm">
						Describe a transaction, or type payee/account text to search past ones.
					</p>
					<h3 class="card-title text-sm">Try saying…</h3>
					<ul class="space-y-1 text-sm">
						{#each NLP_EXAMPLES as phrase}
							<li>
								<button
									type="button"
									class="text-left opacity-70 hover:underline hover:opacity-100"
									onclick={() => useExample(phrase)}
								>
									"{phrase}"
								</button>
							</li>
						{/each}
					</ul>
					<div class="divider text-base-content/50 my-1 text-xs">or start from scratch</div>
					<div class="flex flex-wrap gap-4">
						<button type="button" class="btn btn-outline h-14 flex-1" onclick={onBlankXact}>
							<FilePlusIcon class="size-4" /> Blank transaction
						</button>
						<button type="button" class="btn btn-outline h-14 flex-1" onclick={onBuy}>
							<TrendingUpIcon class="size-4" /> Buy
						</button>
						<button type="button" class="btn btn-outline h-14 flex-1" onclick={onNote}>
							<FileTextIcon class="size-4" /> Note
						</button>
					</div>
				</div>
			</div>
		{:else}
			<!-- Suggested new transaction -->
			{#if parseResult && nlpXact}
				<div
					class="rounded-box border-primary/60 bg-primary/10 flex flex-col gap-1 border-2 p-2 shadow-sm"
				>
					<div class="flex items-center justify-between">
						<span class="text-primary text-xs font-semibold tracking-wide uppercase">
							Suggested new transaction
						</span>
						{#if parseResult.needsReview}
							<div class="badge badge-warning badge-sm text-neutral gap-1 border-transparent">
								<TriangleAlertIcon class="size-3" /> needs review
							</div>
						{:else}
							<div class="badge badge-success badge-sm">looks good</div>
						{/if}
					</div>
					<div class={{ 'pointer-events-none': isSelecting, 'opacity-50': isSelecting }}>
						<JournalXactRow xact={nlpXact} onclick={selectNlpXact} />
					</div>
					{#each RESOLVABLE_FIELDS as { field, label } (field)}
						{const resolution = $derived(parseResult.resolution?.[field])}
						{#if resolution?.kind === 'ambiguous'}
							<div class="flex flex-wrap items-center gap-1 text-xs">
								<span class="opacity-60">{label}?</span>
								{#each resolution.alternatives as alternative (alternative)}
									<button
										type="button"
										class="btn btn-outline btn-xs h-auto py-1 text-left font-normal break-all normal-case"
										onclick={() => chooseAlternative(field, alternative)}
									>
										{alternative}
									</button>
								{/each}
							</div>
						{/if}
					{/each}
				</div>

				<div class="divider text-base-content/50 my-0 text-xs">existing transactions</div>
			{/if}

			<!-- Search results -->
			{#if isLoading}
				<div class="flex justify-center py-8">
					<span class="loading loading-spinner loading-md"></span>
				</div>
			{:else if error}
				<div class="alert alert-error text-sm">{error}</div>
			{:else if hasSearched && templates.length === 0}
				<p class="text-base-content/50 py-8 text-center text-sm">No matching transactions found.</p>
			{:else if templates.length > 0}
				{#if isSelecting}
					<div class="flex justify-center py-4">
						<span class="loading loading-spinner loading-md"></span>
					</div>
				{/if}
				<div
					class={[
						'flex flex-col',
						{ 'pointer-events-none': isSelecting, 'opacity-50': isSelecting }
					]}
				>
					{#each visibleTemplates as template, i (template)}
						<div class="py-2 px-1 {i % 2 === 1 ? 'bg-base-200' : ''}">
							<JournalXactRow xact={template} onclick={selectTemplate} />
						</div>
					{/each}
				</div>
				{#if visibleTemplates.length < templates.length}
					<div class="flex justify-center py-3">
						<button type="button" class="btn btn-outline btn-sm" onclick={showMoreResults}>
							Show More
						</button>
					</div>
				{/if}
			{/if}
		{/if}
	</section>

	<!-- BQL query debug dialog -->
	<dialog bind:this={queryDialog} class="modal">
		<div class="modal-box flex flex-col gap-3">
			<h3 class="text-lg font-bold">Last BQL Query</h3>
			{#if lastQuery}
				<pre class="bg-base-200 overflow-x-auto rounded p-3 text-xs break-all whitespace-pre-wrap">{
					lastQuery
				}</pre>
				<button
					type="button"
					class="btn btn-sm {copySuccess ? 'btn-success' : 'btn-outline'} self-start"
					onclick={copyQuery}
				>
					{copySuccess ? 'Copied!' : 'Copy'}
				</button>
			{:else}
				<p class="text-base-content/60 text-sm">
					No query run yet — type something to search first.
				</p>
			{/if}
			<div class="modal-action mt-0">
				<button type="button" class="btn" onclick={() => queryDialog?.close()}>Close</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button>close</button>
		</form>
	</dialog>
</main>
