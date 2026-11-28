/*
    The pop-up messages. Their text can come from outside the app, such as a server's error.
*/
import { describe, expect, it } from 'vitest';
import { toaster } from '#lib/toaster-svelte';

describe('a message', () => {
	it('is shown as text, not read as HTML', () => {
		const message = 'Upload failed: <img src="x" onerror="alert(1)"> & more';

		toaster.error(message, { label: 'Retry', onclick: () => {} });

		const toast = document.querySelector('#toast-container')!.lastElementChild!;
		expect(toast.querySelector('span')!.textContent).toBe(message);
		expect(toast.querySelector('img')).toBeNull();
		expect(toast.querySelector('button')!.textContent).toBe('Retry');
	});
});
