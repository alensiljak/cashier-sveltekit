<script lang="ts">
	/**
	 * Asks which values to keep when shared settings that were set up separately first meet (see
	 * sync/settingsQuestion.ts).
	 */
	import HelpButton from '#lib/help/HelpButton.svelte';
	import {
		AfterAnswerError,
		answerSettingsQuestion,
		settingsQuestion,
		type SettingsQuestion
	} from '#lib/sync/settingsQuestion';
	import Notifier from '#lib/utils/notifier';

	/** Keys where the other side's value is wanted; this device's is chosen to begin with. */
	let takeTheirs = $state<Record<string, boolean>>({});
	let busy = $state(false);

	$effect(() => {
		void $settingsQuestion;
		takeTheirs = {};
	});

	/** A stored value, for reading. */
	function show(text: string): string {
		try {
			const value = JSON.parse(text);
			return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
		} catch {
			return text;
		}
	}

	function chooseAll(question: SettingsQuestion, theirs: boolean) {
		takeTheirs = Object.fromEntries(question.meeting.differences.map((d) => [d.key, theirs]));
	}

	async function apply(question: SettingsQuestion) {
		busy = true;
		try {
			const keys = Object.keys(takeTheirs).filter((key) => takeTheirs[key]);
			await answerSettingsQuestion(question, new Set(keys));
			Notifier.success(
				question.resume ? 'Shared settings merged' : 'Choices saved. Sync the settings again.'
			);
		} catch (e) {
			const what =
				e instanceof AfterAnswerError
					? 'Choices saved, but the sync did not finish'
					: 'Could not merge the settings';
			Notifier.error(`${what}: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}
</script>

{#if $settingsQuestion}
	{const question = $derived($settingsQuestion)}
	<div class="modal modal-open" role="dialog" aria-labelledby="settings-question-title">
		<div class="modal-box flex max-h-[90vh] max-w-2xl flex-col gap-3">
			<div class="flex items-start justify-between gap-2">
				<h3 id="settings-question-title" class="text-lg font-bold">Which settings to keep?</h3>
				<HelpButton topic="sync" />
			</div>
			<p class="text-sm">
				These shared settings differ between this device and {question.source}, which were set up
				separately. They are not synced until you choose.
			</p>
			<div class="flex gap-2">
				<button type="button" class="btn btn-xs" onclick={() => chooseAll(question, false)}>
					All from this device
				</button>
				<button type="button" class="btn btn-xs" onclick={() => chooseAll(question, true)}>
					All from the other side
				</button>
			</div>
			<ul class="flex-1 touch-pan-y space-y-3 overflow-y-auto">
				{#each question.meeting.differences as d (d.key)}
					<li class="bg-base-200 rounded-box space-y-2 p-3">
						<div class="font-mono text-sm font-semibold break-all">{d.key}</div>
						{#each [false, true] as theirs (theirs)}
							<label class="flex cursor-pointer items-start gap-2">
								<input
									type="radio"
									class="radio radio-sm"
									name="setting-{d.key}"
									checked={!!takeTheirs[d.key] === theirs}
									onchange={() => (takeTheirs[d.key] = theirs)}
								/>
								<span class="min-w-0 flex-1">
									<span class="block text-xs opacity-60">
										{theirs ? 'Other side' : 'This device'}
									</span>
									<span
										class="block max-h-24 overflow-auto font-mono text-xs break-all whitespace-pre-wrap"
									>
										{show(theirs ? d.theirs : d.mine)}
									</span>
								</span>
							</label>
						{/each}
					</li>
				{/each}
			</ul>
			<div class="modal-action mt-0">
				<button
					type="button"
					class="btn btn-ghost"
					disabled={busy}
					onclick={() => settingsQuestion.set(null)}
				>
					Later
				</button>
				<button
					type="button"
					class="btn btn-primary"
					disabled={busy}
					onclick={() => apply(question)}
				>
					Apply
				</button>
			</div>
		</div>
	</div>
{/if}
