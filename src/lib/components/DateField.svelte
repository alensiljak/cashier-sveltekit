<script lang="ts">
	import { onMount } from 'svelte';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { addDays, formatDate, parseDate } from '#lib/utils/dates';
	import { SettingKeys, settings } from '#lib/settings';

	type Props = {
		/** Bindable ISO date (YYYY-MM-DD). */
		value: string | undefined;
		label?: string;
	};
	let { value = $bindable(), label = 'Date' }: Props = $props();

	const DATE_FORMAT_DEFAULT = 'D MMM YYYY';
	let dateFormatValue = $state(DATE_FORMAT_DEFAULT);
	let dateInputEl: HTMLInputElement | undefined;

	let formattedDate = $derived.by(() => {
		if (!value) return label;
		return formatDate(parseDate(value), dateFormatValue);
	});

	function shiftDate(days: number) {
		if (!value) return;
		value = formatDate(addDays(parseDate(value), days));
	}

	onMount(async () => {
		const fmt = await settings.get<string>(SettingKeys.dateFormat);
		if (fmt) dateFormatValue = fmt;
	});
</script>

<div class="flex items-center">
	<CalendarIcon class="h-5 w-5 mr-2 opacity-70" />
	<button type="button" class="btn btn-ghost h-11 w-11 p-0" onclick={() => shiftDate(-1)}>
		<ChevronLeftIcon class="h-4 w-4" />
	</button>
	<div class="relative flex-1">
		<button
			type="button"
			class="field-material flex items-center cursor-pointer px-1 pt-4 pb-1 w-full text-left"
			onclick={() => dateInputEl?.showPicker?.()}
		>
			{formattedDate}
		</button>
		<span class={['field-label', { 'field-label-floated': !!value }]}>{label}</span>
		<input bind:this={dateInputEl} title={label} type="date" class="sr-only" bind:value />
	</div>
	<button type="button" class="btn btn-ghost h-11 w-11 p-0" onclick={() => shiftDate(1)}>
		<ChevronRightIcon class="h-4 w-4" />
	</button>
</div>
