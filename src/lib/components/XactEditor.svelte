<script lang="ts">
	import { selectionMetadata, xact } from '#lib/data/mainStore';
	import { onMount } from 'svelte';
	import PostingEditor from './PostingEditor.svelte';
	import MetadataEditor from './MetadataEditor.svelte';
	import SectionTitle from './SectionTitle.svelte';
	import DateField from './DateField.svelte';
	import { goto } from '$app/navigation';
	import Notifier from '#lib/utils/notifier';
	import appService from '#lib/services/appService';
	import { ensureInitialized, validateSource } from '#lib/services/rustledger';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { resolveAccountSelection } from '#lib/services/accountsService';
	import { SelectionModeMetadata } from '#lib/settings';
	import { getEmptyPostingIndex, xactToBeancountText } from '#lib/utils/xactUtils';
	import { debounce } from '#lib/utils/debounce';
	import { Posting } from '#lib/data/model';
	import { unknownAccountIssues, type ValidationIssue } from '#lib/data/validation';
	import SigmaIcon from '@lucide/svelte/icons/sigma';
	import UserIcon from '@lucide/svelte/icons/user';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import CirclePlusIcon from '@lucide/svelte/icons/circle-plus';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import TagsIcon from '@lucide/svelte/icons/tags';
	import ArrowUpDownIcon from '@lucide/svelte/icons/arrow-up-down';
	import { Big } from 'big.js';

	Notifier.init();

	type Props = {
		onValidationChange?: (issues: ValidationIssue[]) => void;
		/** Called when the inline issue summary is tapped, to show the full details. */
		onShowIssues?: () => void;
	};
	let { onValidationChange, onShowIssues }: Props = $props();

	let metadataExpanded = $state(false);

	// Beancount-style balance weight: a posting with a price (`@`/`@@`) or cost
	// (`{}`) annotation is checked for balance in that currency, not its own —
	// e.g. `7 EUR @@ 11 BAM` weighs 11 BAM, not 7 EUR. Without this, postings
	// priced/costed into a different currency look unbalanced when they aren't.
	function getPostingWeight(posting: Posting): { currency: string; amount: Big } | null {
		if (posting.amount == null) return null;
		const amount = new Big(posting.amount);
		if (posting.costAmount != null && posting.costCurrency) {
			return { currency: posting.costCurrency, amount: amount.times(posting.costAmount) };
		}
		if (posting.priceAmount != null && posting.priceCurrency) {
			const priceAmount = new Big(posting.priceAmount);
			const weight = posting.totalPrice
				? amount.lt(0)
					? priceAmount.times(-1)
					: priceAmount
				: amount.times(priceAmount);
			return { currency: posting.priceCurrency, amount: weight };
		}
		return { currency: posting.currency, amount };
	}

	let sum = $derived.by(() => {
		const totals = new Map<string, Big>();
		for (const posting of $xact?.postings ?? []) {
			const weight = getPostingWeight(posting);
			if (!weight) continue;
			const key = weight.currency || '';
			totals.set(key, (totals.get(key) ?? new Big(0)).plus(weight.amount));
		}
		if (totals.size === 0) return '0';
		// Show the currency each group balanced (or failed to balance) in, even
		// at zero — that's the whole point of surfacing it: confirming *which*
		// currency the transaction balances in, not just whether it's zero.
		return [...totals.entries()]
			.map(([currency, total]) => (currency ? `${total} ${currency}` : `${total}`))
			.join(', ');
	});

	let hasPlaceholder = $derived($xact?.postings?.some((p) => !p.account) ?? false);

	let liveIssues = $state<ValidationIssue[]>([]);
	let wasmIssues = $state<ValidationIssue[]>([]);
	let accountIssues = $state<ValidationIssue[]>([]);
	let knownAccounts = $state<ReadonlySet<string> | null>(null);

	// Error codes that only make sense with full-ledger context (open/close directives,
	// commodity declarations, prior lots, balance assertions). Validating a single
	// transaction in isolation has none of that context, so these would always fire as
	// false positives — see https://github.com/rustledger/rustledger/blob/main/docs/reference/errors.md
	const LEDGER_CONTEXT_ERROR_CODES = new Set([
		'E1001', // Account Not Opened
		'E1002', // Account Already Open
		'E1003', // Account Used After Close
		'E1004', // Account Close With Non-Zero Balance
		'E2001', // Balance Assertion Failed
		'E2002', // Balance Exceeds Tolerance
		'E2003', // Pad Without Balance Assertion
		'E2004', // Multiple Pads for Same Balance
		'E4001', // No Matching Lot
		'E4002', // Insufficient Units
		'E4003', // Ambiguous Lot Match
		'E5001', // Currency Not Declared
		'E5002', // Currency Not Allowed in Account
		'E7003', // Duplicate Option
		'E8001', // Document/Plugin Not Found
		'E8002' // Plugin Execution Failed
	]);

	let liveHasError = $derived(liveIssues.some((i) => i.kind === 'error'));
	let liveSummary = $derived(
		liveIssues.length === 0
			? ''
			: liveIssues.length === 1
				? liveIssues[0].message
				: `${liveIssues[0].message} (+${liveIssues.length - 1} more)`
	);

	/**
	 * Apply a freshly computed live-issue set: show it inline in the flag row (no
	 * toasts, which get in the way while typing) and hand it to the parent, which
	 * keeps a toolbar indicator and the details dialog.
	 */
	function applyLiveIssues(next: ValidationIssue[]) {
		liveIssues = next;
		onValidationChange?.(next);
	}

	/**
	 * Parse+validate the current transaction via the Ledger WASM module and surface
	 * its native error messages, instead of re-implementing balance/placeholder checks in JS.
	 */
	async function validateXactSource(source: string) {
		if (!source) {
			wasmIssues = [];
			return;
		}
		try {
			await ensureInitialized();
			const result = validateSource(source);
			wasmIssues = result.errors
				.filter((err) => !LEDGER_CONTEXT_ERROR_CODES.has(err.code ?? ''))
				.map((err) => ({
					kind: err.severity === 'error' ? 'error' : ('warning' as const),
					message: err.message
				}));
		} catch {
			wasmIssues = [];
		}
	}

	// Debounced so validation runs once a field settles (e.g. amount entry finished)
	// rather than on every keystroke.
	const debouncedValidate = debounce(validateXactSource, 500);

	$effect(() => {
		// A posting with no amount anywhere yet (e.g. a brand-new transaction with two
		// blank postings) has no currency to anchor on, so the WASM validator can only
		// report a spurious "cannot infer currency" interpolation failure — noise for a
		// transaction the user hasn't started filling in. Skip validation (empty source)
		// until there's at least one amount to actually check.
		const hasAnyAmount = $xact?.postings?.some((p) => p.amount != null) ?? false;
		const source = hasAnyAmount && $xact ? xactToBeancountText($xact) : '';
		debouncedValidate(source);
	});

	// The single-transaction WASM check has no ledger context (E1001 is filtered out
	// above), so account existence is checked against the loaded ledger separately —
	// this catches accounts renamed or moved in the book, e.g. a scheduled-transaction
	// template still posting to the old name.
	const ledgerVersion = fullLedgerService.version;

	$effect(() => {
		void $ledgerVersion;
		if (!fullLedgerService.isLoaded) {
			knownAccounts = null;
			return;
		}
		let cancelled = false;
		fullLedgerService
			.getAllAccounts()
			.then((accounts) => {
				if (!cancelled) knownAccounts = new Set(accounts.map((a) => a.name));
			})
			.catch(() => {
				if (!cancelled) knownAccounts = null;
			});
		return () => {
			cancelled = true;
		};
	});

	// Debounced like the WASM check: the effect below re-runs on every xact store
	// change (each keystroke), but the account list only changes on pick/reload.
	// Suggestions are additionally memoized per account list (see validation.ts).
	const debouncedAccountCheck = debounce(
		(accounts: string[], known: ReadonlySet<string> | null) => {
			accountIssues = known ? unknownAccountIssues(accounts, known) : [];
		},
		500
	);

	$effect(() => {
		const accounts = ($xact?.postings ?? []).map((p) => p.account ?? '');
		debouncedAccountCheck(accounts, knownAccounts);
	});

	$effect(() => {
		applyLiveIssues([...wasmIssues, ...accountIssues]);
	});

	$effect(() => {
		if (hasPlaceholder && $xact && $xact.flag !== '!') {
			$xact.flag = '!';
		}
	});
	if (!$xact) {
		goto('/');
	}

	onMount(async () => {
		if ($selectionMetadata) {
			handleEntitySelection();
		}
	});

	async function handleEntitySelection() {
		if (!$selectionMetadata) {
			return;
		}

		// handle selection

		const id = $selectionMetadata.selectedId as string;
		if (id == undefined) {
			console.warn('No item selected');
			Notifier.info('Selection canceled');
			return;
		}

		const defaultCurrency = await appService.getDefaultCurrency();

		switch ($selectionMetadata.selectionType) {
			case 'payee':
				if ($selectionMetadata.selectedId) {
					$xact.payee = id as string;
				}
				break;

			case 'account': {
				// get the posting
				let index = null;
				if (typeof $selectionMetadata.postingIndex === 'number') {
					index = $selectionMetadata.postingIndex;
				} else {
					// redirected from account register, find an appropriate posting
					index = getEmptyPostingIndex($xact);
				}

				// The chosen name is known up front; loading the account only adds its
				// currency, and only when the account exists in the ledger. A missing
				// account or a failed lookup keeps the posting's existing currency
				// (falling back to the default when blank) — see resolveAccountSelection.
				const { accountName, currency } = await resolveAccountSelection(
					id,
					$xact.postings[index].currency,
					defaultCurrency
				);

				$xact.postings[index].account = accountName;
				$xact.postings[index].currency = currency;

				// todo: validateCurrencies();
				break;
			}
		}

		// reset the selection mode
		selectionMetadata.set(undefined);
	}

	function onAddPostingClicked() {
		if (!$xact) {
			Notifier.error('The transaction is not initialized!');
			return;
		}

		xact.update((current) => ({ ...current, postings: [...current.postings, new Posting()] }));
	}

	const onAccountClicked = async (index: number) => {
		const meta = new SelectionModeMetadata();
		meta.postingIndex = index;
		meta.selectionType = 'account';
		selectionMetadata.set(meta);

		await goto('/accounts');
	};

	const onPayeeClicked = async () => {
		// select a payee
		const meta = new SelectionModeMetadata();
		meta.selectionType = 'payee';
		selectionMetadata.set(meta);

		await goto('/payees');
	};

	function onPostingAccountClicked(index: number) {
		if (onAccountClicked) {
			onAccountClicked(index);
		}
	}

	function onMetaChange(meta: Record<string, string>) {
		if ($xact) $xact.meta = meta;
	}
</script>

<div class="flex flex-col space-y-3 py-2">
	<DateField bind:value={$xact.date} />
	<div class="flex items-center justify-between gap-2">
		<div class="join">
			<button
				type="button"
				title="Mark as incomplete / needs review"
				class={[
					'join-item btn btn-sm',
					{ 'btn-warning': $xact.flag === '!', 'btn-outline': $xact.flag !== '!' }
				]}
				onclick={() => ($xact.flag = '!')}
			>
				<TriangleAlertIcon class="h-4 w-4" />
				<span>!</span>
			</button>
			<button
				type="button"
				title="Mark as complete"
				class={[
					'join-item btn btn-sm',
					{ 'btn-success': $xact.flag === '*', 'btn-outline': $xact.flag !== '*' }
				]}
				disabled={hasPlaceholder}
				onclick={() => ($xact.flag = '*')}
			>
				<CircleCheckIcon class="h-4 w-4" />
				<span>*</span>
			</button>
		</div>
		{#if liveIssues.length > 0}
			<button
				type="button"
				class="flex min-w-0 flex-1 items-center gap-1 text-left text-xs {liveHasError
					? 'text-error'
					: 'text-warning'}"
				title={liveSummary}
				onclick={() => onShowIssues?.()}
			>
				<TriangleAlertIcon class="h-4 w-4 shrink-0" />
				<span class="truncate">{liveSummary}</span>
			</button>
		{/if}
		<button
			type="button"
			class={['btn btn-sm btn-outline', { 'btn-active': metadataExpanded }]}
			onclick={() => (metadataExpanded = !metadataExpanded)}
		>
			<TagsIcon class="h-4 w-4" />
			<span>
				Meta{$xact?.meta && Object.keys($xact.meta).length > 0
					? ` (${Object.keys($xact.meta).length})`
					: ''}
			</span>
		</button>
	</div>
	{#if metadataExpanded}
		<div class="bg-base-200 space-y-2 rounded-lg p-3">
			<MetadataEditor meta={$xact?.meta} onChange={onMetaChange} />
		</div>
	{/if}
	<div class="flex items-center">
		<UserIcon class="mr-2 h-5 w-5 opacity-70" />
		<div class="relative w-full">
			<input
				title="Payee"
				placeholder=" "
				type="text"
				class="field-material peer w-full cursor-pointer px-1 pt-4 pb-1"
				readonly
				bind:value={$xact.payee}
				onclick={onPayeeClicked}
			/>
			<span class="field-label">Payee</span>
		</div>
	</div>
	<div class="flex items-center">
		<FileTextIcon class="mr-2 h-5 w-5 opacity-70" />
		<div class="relative w-full">
			<input
				title="Note"
				placeholder=" "
				type="text"
				class="field-material peer w-full px-1 pt-4 pb-1"
				bind:value={$xact.note}
			/>
			<span class="field-label">Note</span>
		</div>
	</div>

	<!-- postings sum -->
	<div class="flex items-center justify-between px-1">
		<div class="flex items-center gap-2">
			<SectionTitle class="text-xs opacity-70">Postings:</SectionTitle>
			{#if ($xact?.postings?.length ?? 0) > 1}
				<a
					href="/postings/reorder"
					class="btn btn-outline btn-square btn-sm"
					aria-label="Reorder postings"
					title="Reorder postings"
				>
					<ArrowUpDownIcon class="h-4 w-4" />
				</a>
			{/if}
		</div>
		<span class="flex items-center gap-1 text-sm opacity-70">
			<SigmaIcon class="h-3.5 w-3.5" />
			<data>{sum}</data>
		</span>
	</div>
	<!-- posting list -->
	<div>
		{#each $xact?.postings as posting, index (posting)}
			<PostingEditor {index} onAccountClicked={(event) => onPostingAccountClicked(index)} />
		{/each}
		<button
			type="button"
			class="btn btn-ghost btn-sm border-base-300 mt-1 mb-6 w-full border border-dashed"
			onclick={onAddPostingClicked}
			title="Add posting"
		>
			<CirclePlusIcon class="h-4 w-4" />
			<span>Add posting</span>
		</button>
	</div>
</div>
