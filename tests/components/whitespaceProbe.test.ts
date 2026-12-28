import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, it } from 'vitest';
import WhitespaceProbe from './WhitespaceProbe.svelte';

afterEach(cleanup);

describe('whitespace probe', () => {
	for (const variant of ['a', 'b', 'c', 'd', 'e']) {
		it(`variant ${variant}`, () => {
			render(WhitespaceProbe, { variant });
			// eslint-disable-next-line no-console
			console.log(variant, JSON.stringify(document.body.textContent));
		});
	}
});
