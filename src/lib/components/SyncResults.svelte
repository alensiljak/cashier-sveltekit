<script lang="ts">
	/**
	 * What an upload or download with a channel's folder did, and what is left for the user to
	 * decide: conflicts and deletions of Beancount files. Nothing is overwritten or deleted without
	 * being asked.
	 */
	import { applyDeletion, resolveConflict } from '#lib/services/folder/files';
	import type { FileSession, SyncLine } from '#lib/services/folder/fileSession';
	import type { SyncDirection } from '#lib/services/folder/syncPlan';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import { touchesLedger } from '#lib/services/s3StatusView';

	interface Props {
		lines: SyncLine[];
		/** The session of the run; its manifests are what conflicts and deletions are settled by. */
		session: FileSession | null;
		/** A run, or settling what it left, is under way. */
		busy: boolean;
		/**
		 * Set after a run that left conflicts, to ask whether to overwrite the losing side: the
		 * storage after an upload, this device after a download.
		 */
		overwrite: SyncDirection | null;
		/** "bucket" or "folder". */
		where: string;
		/** The page that compares the Beancount files. */
		filesHref: string;
		/** Something was overwritten or deleted. */
		onsettled?: () => void;
	}

	let {
		lines = $bindable(),
		session,
		busy = $bindable(),
		overwrite = $bindable(),
		where,
		filesHref,
		onsettled
	}: Props = $props();

	const conflicts = $derived(lines.filter((l) => l.outcome === 'conflict'));
	const problems = $derived(lines.filter((l) => l.outcome === 'error'));
	const pendingDeletes = $derived(lines.filter((l) => l.outcome === 'pending-delete'));
	const changed = $derived(
		lines.filter(
			(l) => l.outcome === 'uploaded' || l.outcome === 'downloaded' || l.outcome === 'deleted'
		)
	);

	/** Runs `apply` on each of the lines and shows what became of them. */
	async function settle(targets: SyncLine[], apply: (line: SyncLine) => Promise<SyncLine>) {
		busy = true;
		try {
			const results: SyncLine[] = [];
			for (const line of targets) results.push(await apply(line));
			lines = lines.map((l) => results[targets.indexOf(l)] ?? l);
			if (touchesLedger(results)) void reloadLedgerFromOpfs();
		} finally {
			busy = false;
			onsettled?.();
		}
	}

	/** Applies the deletions the user confirmed: one line, or all pending ones. */
	const applyDeletions = (targets: SyncLine[]) => {
		if (session) void settle(targets, (line) => applyDeletion(session, line));
	};

	const resolve = (targets: SyncLine[], keep: 'local' | 'remote') => {
		if (session) void settle(targets, (line) => resolveConflict(session, line, keep));
	};

	function confirmOverwrite() {
		const keep = overwrite === 'upload' ? 'local' : 'remote';
		overwrite = null;
		resolve(conflicts, keep);
	}
</script>

{#if lines.length || busy}
	<div class="card bg-base-200 shadow-sm">
		<div class="card-body gap-2 p-4">
			<h2 class="card-title text-sm">
				Progress
				{#if busy}<span class="loading loading-spinner loading-xs"></span>{/if}
			</h2>
			<p class="text-base-content/70 text-sm">
				{busy ? 'Working… ' : ''}{changed.length} transferred, {conflicts.length} conflicts,
				{problems.length}
				errors.
			</p>

			{#if pendingDeletes.length}
				<div class="card border-error/40 bg-base-200 border p-3">
					<h3 class="font-semibold">Deletions to confirm</h3>
					<p class="text-base-content/70 text-xs">
						Nothing has been deleted yet. Deleting a file removes it from the {where} or from this
						device, and the other devices follow on their next sync.
					</p>
					<ul class="my-2 space-y-1 text-sm">
						{#each pendingDeletes as line (line.path)}
							<li>
								<span class="font-mono text-xs break-all">{line.path}</span>
								<span class="text-error text-xs">
									{line.deletes === 'storage'
										? `will be deleted from the ${where}`
										: 'will be deleted from this device'}
								</span>
							</li>
						{/each}
					</ul>
					<div class="flex gap-2">
						<button
							class="btn btn-sm btn-error"
							disabled={busy}
							onclick={() => applyDeletions(pendingDeletes)}
						>
							Delete {pendingDeletes.length}
							{pendingDeletes.length === 1 ? 'file' : 'files'}
						</button>
						<button
							class="btn btn-sm btn-ghost"
							disabled={busy}
							onclick={() =>
								(lines = lines.map((l) =>
									l.outcome === 'pending-delete' ? { ...l, outcome: 'skipped' } : l
								))
							}
						>
							Keep them
						</button>
					</div>
				</div>
			{/if}

			{#each conflicts as line (line.path)}
				<div class="card bg-base-200 p-3">
					<div class="font-mono text-sm break-all">{line.path}</div>
					<div class="text-warning text-xs">{line.message}</div>
					<div class="mt-2 flex gap-2">
						<button
							class="btn btn-sm btn-outline"
							disabled={busy}
							onclick={() => resolve([line], 'local')}
						>
							Keep this device
						</button>
						<button
							class="btn btn-sm btn-outline"
							disabled={busy}
							onclick={() => resolve([line], 'remote')}
						>
							Keep {where}
						</button>
					</div>
				</div>
			{/each}

			<ul class="space-y-1 text-sm">
				{#each
					lines.filter(
						(l) =>
							l.outcome !== 'conflict' &&
							l.outcome !== 'unchanged' &&
							l.outcome !== 'pending-delete'
					) as line (line.path)
				}
					<li class={line.outcome === 'error' ? 'text-error' : ''}>
						<span class="font-mono text-xs break-all">{line.path}</span>:
						{line.outcome}{line.message ? ` (${line.message})` : ''}
					</li>
				{/each}
			</ul>
		</div>
	</div>
{/if}

{#if overwrite && conflicts.length}
	{const toStorage = $derived(overwrite === 'upload')}
	{const many = $derived(conflicts.length > 1)}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="text-lg font-bold">
				{toStorage ? `Overwrite the ${where}?` : 'Overwrite this device?'}
			</h3>
			<p class="py-2 text-sm">
				{many ? 'These files were' : 'This file was'} changed on this device and in the {where}.
				{#if toStorage}
					Continuing replaces the {where}'s {many ? 'versions' : 'version'} with this device's.
					Other devices will take {many ? 'them' : 'it'} on their next sync.
				{:else}
					Continuing replaces this device's {many ? 'versions' : 'version'} with the {where}'s. The
					local changes are lost.
				{/if}
			</p>
			<ul class="space-y-1 text-sm">
				{#each conflicts as line (line.path)}
					<li class="font-mono text-xs break-all">{line.path}</li>
				{/each}
			</ul>
			<p class="text-base-content/70 py-2 text-xs">
				To see the differences first, cancel and open the diff view of the
				<a class="link" href={filesHref}>Beancount files</a>. The conflict can be resolved there
				too.
			</p>
			<div class="modal-action">
				<button class="btn btn-ghost" onclick={() => (overwrite = null)}>Cancel</button>
				<button class="btn btn-warning" disabled={busy} onclick={confirmOverwrite}>
					{toStorage ? `Overwrite ${where}` : 'Overwrite this device'}
				</button>
			</div>
		</div>
	</div>
{/if}
