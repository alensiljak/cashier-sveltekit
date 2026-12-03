<script lang="ts">
	import { page } from '$app/state';
	import Fab from '#lib/components/FAB.svelte';
	import ScheduleEditor from '#lib/components/ScheduleEditor.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import XactEditor from '#lib/components/XactEditor.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import Notifier from '#lib/utils/notifier';
	import { saveScx } from '#lib/services/scxService';
	import { ScheduledXact, xact } from '#lib/data/mainStore';
	import type { ScheduledTransaction, Xact } from '#lib/data/model';
	import { bookXacts } from '#lib/utils/xactBooker';

	const id = page.params.id;

	Notifier.init();

	async function onFabClicked() {
		try {
			await saveData();
		} catch (err: any) {
			Notifier.error(err.message as string);
			console.error(err);
		}
	}

	/**
	 * Warns (without blocking the save) when the single elided posting cannot be filled by the
	 * ledger engine, e.g. because the other postings balance in several currencies.
	 */
	async function warnIfUnbookable(tx: Xact) {
		const elided = tx.postings.filter((p) => p.amount == null);
		if (elided.length !== 1 || tx.postings.length < 2) return;
		try {
			const [booked] = await bookXacts([JSON.parse(JSON.stringify(tx))]);
			if (booked.postings.some((p) => p.amount == null)) {
				Notifier.warning(
					'The ledger cannot work out the empty posting amount (e.g. several currencies). Set it explicitly.'
				);
			}
		} catch (err) {
			console.warn('Booking check failed', err);
		}
	}

	async function saveData() {
		if (!$ScheduledXact) {
			Notifier.info('Scheduled Transaction does not exist!');
			return;
		}
		if (!$xact) {
			throw new Error('Transaction not found in app state!');
		}

		// Use the current Xact.
		const clonedXact = JSON.parse(JSON.stringify($xact));
		await warnIfUnbookable(clonedXact);
		$ScheduledXact.transaction = clonedXact;
		// use transaction date.
		$ScheduledXact.nextDate = $xact.date as string;

		let raw: ScheduledTransaction = JSON.parse(JSON.stringify($ScheduledXact));
		await saveScx(raw);

		Notifier.success('Scheduled transaction saved');
		history.back();
	}
</script>

<main>
	<Toolbar title="Scheduled Transaction Edit">
		{#snippet actions()}
			<HelpButton topic="scx-edit" />
		{/snippet}
	</Toolbar>
	<section class="p-1">
		<XactEditor />

		<hr class="border-neutral/25 my-3 border-t-4!" />

		<ScheduleEditor />

		<Fab onclick={onFabClicked} />
	</section>
</main>
