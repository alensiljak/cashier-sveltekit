/**
 * The /api/proxy endpoint's HTTP wiring: it requires the proxy key and rejects
 * hosts outside its allowlist. Needs the real preview server (PROXY_KEY is set
 * by playwright.config.ts), so it stays E2E; the allowlist logic itself is
 * unit-tested in tests/unit/proxy.test.ts / proxyFetch.test.ts.
 *
 * The price-download page flows that used to live in price-download.spec.ts
 * moved to tests/components/priceDownload.test.ts.
 */
import { expect, test } from './fixtures';

test('proxy requires the key and rejects hosts outside its allowlist', async ({ request }) => {
	const target = encodeURIComponent('https://example.com/');

	const unauthorized = await request.get(`/api/proxy?url=${target}`);
	expect(unauthorized.status()).toBe(401);

	const response = await request.get(`/api/proxy?url=${target}`, {
		headers: { 'X-Proxy-Key': 'e2e-proxy-key' }
	});
	expect(response.status()).toBe(403);
	expect(await response.json()).toEqual({ error: 'Host not allowed: example.com' });
});
