/*
    ScheduleEditor component tests — the recurrence part of the scheduled-
    transaction editor. No props: it reads/writes the shared `ScheduledXact`
    store (#lib/data/mainStore), mirroring the e2e flow in user-flows.spec.ts
    ("a journal transaction can be scheduled to repeat").
*/
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import ScheduleEditor from '#lib/components/ScheduleEditor.svelte';
import { ScheduledXact } from '#lib/data/mainStore';
import { ScheduledTransaction } from '#lib/data/model';
import { RecurrencePeriods } from '#lib/enums';
import { resetAppMocks } from '../helpers/renderRoute';

beforeEach(() => {
	resetAppMocks();
	ScheduledXact.set(new ScheduledTransaction());
});

afterEach(() => {
	cleanup();
});

/** The recurrence radios, in template order: Never, Every ... */
function recurrenceRadios(container: HTMLElement): HTMLInputElement[] {
	return Array.from(container.querySelectorAll('input[type=radio][name=recurrence]'));
}

describe('ScheduleEditor', () => {
	it('starts on Never with the count/period inputs hidden', () => {
		const { container } = render(ScheduleEditor);

		const radios = recurrenceRadios(container);
		expect(radios).toHaveLength(2);
		expect(radios[0].checked).toBe(true);
		expect(container.querySelector('input[type=number]')).toBeNull();
		expect(container.querySelector('select')).toBeNull();
	});

	it('choosing Every ... reveals the interval and writes count/period to the store', async () => {
		const { container } = render(ScheduleEditor);

		await fireEvent.click(recurrenceRadios(container)[1]); // Every ...

		const countInput = container.querySelector('input[type=number]') as HTMLInputElement;
		const periodSelect = container.querySelector('select') as HTMLSelectElement;
		expect(countInput).not.toBeNull();
		expect(periodSelect).not.toBeNull();
		// the period options come from RecurrencePeriods
		expect(Array.from(periodSelect.options).map((o) => o.value)).toEqual(
			Object.values(RecurrencePeriods)
		);

		await fireEvent.input(countInput, { target: { value: '1' } });
		await fireEvent.change(periodSelect, { target: { value: 'months' } });

		expect(get(ScheduledXact).count).toBe(1);
		expect(get(ScheduledXact).period).toBe('months');
	});

	it('switching back to Never clears count and period', async () => {
		const scx = new ScheduledTransaction();
		scx.count = 3;
		scx.period = RecurrencePeriods.Months;
		ScheduledXact.set(scx);
		const { container } = render(ScheduleEditor);

		// starts on Every ... because count/period are set
		expect(recurrenceRadios(container)[1].checked).toBe(true);

		await fireEvent.click(recurrenceRadios(container)[0]); // Never

		expect(get(ScheduledXact).count).toBeUndefined();
		expect(get(ScheduledXact).period).toBeUndefined();
	});

	it('choosing On ... reveals the end date and writes it to the store; Never clears it', async () => {
		const { container } = render(ScheduleEditor);

		const endRadios = Array.from(container.querySelectorAll('input[type=radio][name=end]'));
		await fireEvent.click(endRadios[1]); // On ...

		const dateInput = container.querySelector('input[type=date]') as HTMLInputElement;
		expect(dateInput).not.toBeNull();
		await fireEvent.input(dateInput, { target: { value: '2027-01-31' } });
		expect(get(ScheduledXact).endDate).toBe('2027-01-31');

		await fireEvent.click(endRadios[0]); // Never
		expect(get(ScheduledXact).endDate).toBeUndefined();
	});

	it('binds the remarks textarea to the store', async () => {
		const { getByText } = render(ScheduleEditor);

		const textarea = getByText('Remarks').parentElement?.querySelector(
			'textarea'
		) as HTMLTextAreaElement;
		await fireEvent.input(textarea, { target: { value: 'monthly rent' } });

		expect(get(ScheduledXact).remarks).toBe('monthly rent');
	});
});
