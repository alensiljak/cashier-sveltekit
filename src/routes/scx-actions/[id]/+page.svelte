<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import JournalXactRow from '#lib/components/JournalXactRow.svelte';
	import SquareButton from '#lib/components/SquareButton.svelte';
	import SquareButtonGroup from '#lib/components/SquareButtonGroup.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import { ScheduledXact, xact, xactId } from '#lib/data/mainStore';
	import type { ScheduledTransaction, ScxId, Xact } from '#lib/data/model';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import Notifier from '#lib/utils/notifier';
	import { calculateNextIteration } from '#lib/scheduledTransactions';
	import { removeScx, saveScx } from '#lib/services/scxService';
	import ChevronsRightIcon from '@lucide/svelte/icons/chevrons-right';
	import SquarePenIcon from '@lucide/svelte/icons/square-pen';
	import ScrollIcon from '@lucide/svelte/icons/scroll';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { onMount } from 'svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';

	Notifier.init();

	// dialog modals
	let isEnterConfirmationOpen = $state(false);
	let isSkipConfirmationOpen = $state(false);
	let isDeleteConfirmationOpen = $state(false);

	const id = page.params.id;

	onMount(() => {
		if (!id) {
			goto('/');
		}
	});

	/**
	 * Close all dialogs.
	 */
	function closeModal() {
		isEnterConfirmationOpen = false;
		isSkipConfirmationOpen = false;
		isDeleteConfirmationOpen = false;
	}

	async function deleteXact(id: ScxId) {
		await removeScx(id);

		Notifier.success('Scheduled transaction deleted');

		history.back();
	}

	async function onEnterClicked() {
		isEnterConfirmationOpen = true;
	}

	async function enterXact() {
		// Create the journal transaction and save it right away, so cancelling the edit
		// afterwards still leaves it in the journal. Done before moving the schedule on:
		// if saving fails, the occurrence is not lost.
		const newTx: Xact = JSON.parse(JSON.stringify($xact));
		// clear the id field, if any, to get a new one on save.
		newTx.id = undefined;
		// Store the template as-is rather than via Beancount text: parsing would book the
		// transaction and fill in the elided amount, which the user would have to clear
		// again when editing. The editor validates the transaction on every change.
		const stored = await (await getXactStore()).appendXact(newTx);
		// Re-parse the full book in the background.
		void reloadLedgerFromOpfs();

		// update the iteration date
		await skip();

		Notifier.success('Transaction created');

		// Open the saved transaction for editing; saving on /tx then updates it
		// instead of appending another one.
		xact.set(stored.xact);
		xactId.set(stored.id);

		// open the transaction. Maintain page navigation history.
		await goto('/tx', { replace: true });
	}

	async function onEnterConfirmed() {
		closeModal();

		try {
			await enterXact();
		} catch (error) {
			Notifier.error((error as Error).message);
		}
	}

	async function onDeleteClick() {
		isDeleteConfirmationOpen = true;
	}

	async function onDeleteConfirmed() {
		closeModal();

		const id = $ScheduledXact.id as ScxId;
		await deleteXact(id);
	}

	async function onEditClicked(id: any) {
		await goto(`/scx-editor/${id}`);
	}

	async function onSkipClicked() {
		// confirm dialog
		isSkipConfirmationOpen = true;
	}

	async function onSkipConfirmed() {
		closeModal();

		await skip();
		Notifier.success('Transaction skipped to next iteration');
		history.back();
	}

	/**
	 * Saves the Scheduled Transaction record.
	 */
	async function saveData() {
		let raw: ScheduledTransaction = JSON.parse(JSON.stringify($ScheduledXact));
		return await saveScx(raw);
	}

	/**
	 * Skips the next iteration.
	 */
	async function skip() {
		let stx: ScheduledTransaction = $ScheduledXact;
		if (!stx) {
			throw new Error('The scheduled transaction reference is invalid!');
		}

		const startDate = stx.nextDate;
		const count = stx.count as number;
		const period = stx.period;
		const endDate = stx.endDate;

		validateSchedule(stx);

		// todo: handle the one-off occurrence (no count and no period)

		// calculate the next iteration.
		let newDate = calculateNextIteration(startDate, count, period, endDate);
		if (!newDate) {
			// throw new Error(`invalid date calculated: ${newDate}`)
			// Passed the End Date.
			newDate = '0000-00-00';
		}

		// update the date on the transaction
		let templateTx: Xact = JSON.parse(JSON.stringify($xact));
		templateTx.date = newDate;
		stx.transaction = templateTx;
		//tx.value = templateTx
		stx.nextDate = newDate;

		$ScheduledXact = stx;

		const result = await saveData();
		if (!result) {
			Notifier.error('transaction not saved!');
		}
	}

	function validateSchedule(schTx: ScheduledTransaction) {
		// A schedule can't have no repetitions and no end. Skipping the date would result
		// in an invalid situation.
		if (!schTx.endDate && !(schTx.count || schTx.period)) {
			throw new Error('A schedule must have either an end date or a repetition pattern.');
		}
	}
</script>

<main>
	<Toolbar title="Scheduled Transaction Actions">
		{#snippet actions()}
			<HelpButton topic="scx-actions" />
		{/snippet}
	</Toolbar>

	<section class="p-1">
		<JournalXactRow xact={$xact} />

		<!-- recurrence details -->
		<div class="mt-4">
			{#if $ScheduledXact.count}
				<span>Repeats every {$ScheduledXact.count} {$ScheduledXact.period}.</span>
			{/if}
			{#if $ScheduledXact.endDate}
				<p>until {$ScheduledXact.endDate}.</p>
			{/if}
		</div>

		<!-- remarks -->
		<div>
			<p>Remarks:</p>
			<textarea class="textarea w-full rounded border-0" rows="5" readonly>{
				$ScheduledXact.remarks
			}</textarea>
		</div>

		<!-- actions -->
		<SquareButtonGroup>
			<SquareButton Icon={ScrollIcon} classes="bg-primary text-accent" onclick={onEnterClicked}>
				Enter
			</SquareButton>
			<SquareButton
				Icon={ChevronsRightIcon}
				classes="bg-accent text-secondary"
				onclick={onSkipClicked}
			>
				Skip
			</SquareButton>
			<SquareButton
				Icon={SquarePenIcon}
				classes="bg-accent text-secondary"
				onclick={() => onEditClicked($ScheduledXact.id)}
			>
				Edit
			</SquareButton>
			<SquareButton Icon={TrashIcon} classes="bg-secondary text-accent" onclick={onDeleteClick}>
				Delete
			</SquareButton>
		</SquareButtonGroup>
	</section>
</main>

<!-- "Enter" dialog -->
<input
	type="checkbox"
	id="enter-confirmation-modal"
	class="modal-toggle"
	bind:checked={isEnterConfirmationOpen}
/>
<dialog class="modal">
	<div class="modal-box">
		<header class="flex justify-between">
			<h2 class="text-lg font-bold">Confirm Creation</h2>
		</header>
		<article>
			<p class="py-4 opacity-60">Do you want to enter this transaction into the journal?</p>
		</article>
		<footer class="flex justify-end gap-4">
			<button type="button" class="btn btn-ghost" onclick={closeModal}>Cancel</button>
			<button type="button" class="btn btn-primary text-primary-content" onclick={onEnterConfirmed}>
				OK
			</button>
		</footer>
	</div>
</dialog>

<!-- "Skip" dialog -->
<input
	type="checkbox"
	id="skip-confirmation-modal"
	class="modal-toggle"
	bind:checked={isSkipConfirmationOpen}
/>
<dialog class="modal">
	<div class="modal-box">
		<header class="flex justify-between">
			<h2 class="text-lg font-bold">Confirm Skip</h2>
		</header>
		<article>
			<p class="py-4 opacity-60">Do you want to skip the next iteration?</p>
		</article>
		<footer class="flex justify-end gap-4">
			<button type="button" class="btn btn-ghost" onclick={closeModal}>Cancel</button>
			<button type="button" class="btn btn-primary text-primary-content" onclick={onSkipConfirmed}>
				OK
			</button>
		</footer>
	</div>
</dialog>

<!-- "Delete" dialog -->
<input
	type="checkbox"
	id="delete-scx-confirmation-modal"
	class="modal-toggle"
	bind:checked={isDeleteConfirmationOpen}
/>
<dialog class="modal">
	<div class="modal-box">
		<header class="flex justify-between">
			<h2 class="text-lg font-bold">Confirm Delete</h2>
		</header>
		<article>
			<p class="py-4 opacity-60">
				Do you want to delete the scheduled transaction {$ScheduledXact.transaction?.payee}?
			</p>
		</article>
		<footer class="flex justify-end gap-4">
			<button type="button" class="btn btn-ghost" onclick={closeModal}>Cancel</button>
			<button
				type="button"
				class="btn btn-primary text-primary-content"
				onclick={onDeleteConfirmed}
			>
				OK
			</button>
		</footer>
	</div>
</dialog>
