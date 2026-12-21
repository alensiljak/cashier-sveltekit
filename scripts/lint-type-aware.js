#!/usr/bin/env node
// Wrapper around `oxlint --type-aware` that filters the known false positive:
// tsgolint's native TS 7 compiler rejects the `contentMappers` tsconfig field
// (requires --runExternalCode, not exposed by oxlint). This is a documented
// limitation — SvelteKit projects need contentMappers for TS 7 + svelte-check.
// See: https://github.com/oxc-project/tsgolint
import { execSync } from 'node:child_process';

try {
	const output = execSync('npx oxlint --type-aware --format json .', {
		encoding: 'utf-8',
		stdio: ['pipe', 'pipe', 'pipe']
	});
	console.log(output);
	process.exit(0);
} catch (err) {
	const stdout = err.stdout || '';
	const stderr = err.stderr || '';

	let result;
	try {
		result = JSON.parse(stdout);
	} catch {
		console.error(stdout);
		console.error(stderr);
		process.exit(1);
	}

	const diagnostics = result.diagnostics || [];
	const filtered = diagnostics.filter((d) => {
		const text = (d.message || '') + ' ' + (d.help || '');
		return !text.includes('Content mappers require') && !text.includes('runExternalCode');
	});

	if (filtered.length === 0) {
		console.log(
			'No lint errors (1 known false positive filtered: contentMappers tsconfig limitation in tsgolint).'
		);
		process.exit(0);
	}

	console.error(stdout);
	console.error(stderr);
	process.exit(1);
}
