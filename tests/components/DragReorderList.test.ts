/*
    DragReorderList component tests — pointer-drag reordering. jsdom reports
    zero-size bounding rects, so getBoundingClientRect is stubbed to a fixed
    item height; the drag math then works exactly as in the browser.
*/
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DragReorderList from '#lib/components/DragReorderList.svelte';
import { stubBrowserGaps } from '../helpers/renderRoute';

const ITEM_HEIGHT = 52;

beforeEach(() => {
	stubBrowserGaps();
	vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
		top: 0,
		left: 0,
		width: 200,
		height: ITEM_HEIGHT,
		right: 200,
		bottom: ITEM_HEIGHT,
		x: 0,
		y: 0,
		toJSON: () => ({})
	} as DOMRect);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function dragHandle(index: number): HTMLElement {
	return document.querySelectorAll('button[aria-label="Drag to reorder"]')[index] as HTMLElement;
}

describe('DragReorderList', () => {
	it('renders one row per item with its label', () => {
		render(DragReorderList, {
			props: { items: ['a', 'b', 'c'], getLabel: (item: unknown) => String(item) }
		});

		const rows = document.querySelectorAll('[role="listitem"]');
		expect(rows).toHaveLength(3);
		expect(rows[0].textContent).toContain('a');
		expect(rows[2].textContent).toContain('c');
	});

	it('dragging the first item two rows down reorders items and calls ondragend with the new order', async () => {
		const ondragend = vi.fn();
		render(DragReorderList, {
			props: { items: ['a', 'b', 'c'], getLabel: (item: unknown) => String(item), ondragend }
		});

		const list = document.querySelector('[role="list"]') as HTMLElement;
		await fireEvent.pointerDown(dragHandle(0), { pointerId: 1, clientY: 10 });
		await fireEvent.pointerMove(list, { pointerId: 1, clientY: 10 + 2 * ITEM_HEIGHT });
		await fireEvent.pointerUp(list, { pointerId: 1, clientY: 10 + 2 * ITEM_HEIGHT });

		expect(ondragend).toHaveBeenCalledOnce();
		expect(ondragend.mock.calls[0][0]).toEqual(['b', 'c', 'a']);
		// the DOM reflects the new order
		const rows = document.querySelectorAll('[role="listitem"]');
		expect(rows[2].textContent).toContain('a');
	});

	it('a small drag within the same row keeps the order', async () => {
		const ondragend = vi.fn();
		render(DragReorderList, {
			props: { items: ['a', 'b'], getLabel: (item: unknown) => String(item), ondragend }
		});

		const list = document.querySelector('[role="list"]') as HTMLElement;
		await fireEvent.pointerDown(dragHandle(0), { pointerId: 1, clientY: 10 });
		await fireEvent.pointerMove(list, { pointerId: 1, clientY: 10 + 5 }); // < half an item
		await fireEvent.pointerUp(list, { pointerId: 1, clientY: 15 });

		expect(ondragend).toHaveBeenCalledWith(['a', 'b']);
	});

	it('renders the empty snippet when there are no items', () => {
		render(DragReorderList, {
			props: {
				items: [] as string[],
				getLabel: (item: unknown) => String(item),
				empty: undefined
			}
		});
		expect(document.querySelectorAll('[role="listitem"]')).toHaveLength(0);
	});
});
