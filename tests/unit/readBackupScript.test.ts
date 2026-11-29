// @vitest-environment node
/*
    scripts/read_backup.py, which reads a saved file outside Cashier, run against the sample files
    (tests/data/backup/). It needs uv, which also fetches the script's dependencies on first use;
    without it the tests are skipped.
*/
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

/** What opens the encrypted sample, and the credentials of the format 2 one. */
const PASSPHRASE = 'sample backup passphrase';
const TIMEOUT = 120_000;

const hasUv = spawnSync('uv', ['--version']).status === 0;

function readAt(path: string, args: string[] = [], input = '') {
	const run = spawnSync('uv', ['run', 'scripts/read_backup.py', path, ...args], {
		input,
		encoding: 'utf8',
		timeout: TIMEOUT
	});
	return { status: run.status, out: run.stdout, err: run.stderr };
}

const read = (name: string, args: string[] = [], input = '') =>
	readAt(`tests/data/backup/${name}`, args, input);

function readJson(name: string, args: string[] = [], input = '') {
	const run = read(name, args, input);
	expect(run.status, run.err).toBe(0);
	return JSON.parse(run.out);
}

const payees = (list: { transaction: { payee: string } }[]) => list.map((s) => s.transaction.payee);

describe.skipIf(!hasUv)('read_backup.py', { timeout: TIMEOUT }, () => {
	it.each(['v1.json', 'v2.json'])('reads the list formats: %s', (name) => {
		const backup = readJson(name);

		expect(payees(backup.scx)).toEqual(['Sample Rent', 'Sample Gym']);
		expect(backup.settings.currency).toBe('EUR');
	});

	it('decrypts the credentials of format 2 only when told to', () => {
		expect(readJson('v2.json').secrets).toMatch(/--credentials/);

		const backup = readJson('v2.json', ['--credentials'], `${PASSPHRASE}\n`);

		expect(JSON.stringify(backup.secrets)).toContain('sample-dav-password');
	});

	it('reads a format 3 file that is not encrypted, with its stores decoded', () => {
		const backup = readJson('v3.json.gz');

		expect(backup.settings.currency).toBe('EUR');
		expect(payees(backup.scx)).toEqual(['Sample Rent', 'Sample Gym']);
		expect(backup.workingSet.map((x: { payee: string }) => x.payee)).toEqual(['Sample Grocer']);
		expect(backup.device.settings.peerName).toBe('Sample phone');
		expect(backup).not.toHaveProperty('credentials');
	});

	it('checks the signature, and says so when it is wrong', () => {
		expect(readJson('v3.json.gz').signature).toMatch(/^valid, signed by device \w{4}-\w{4} /);
		expect(readJson('v2.json').signature).toBe('not signed');

		const text = gunzipSync(readFileSync('tests/data/backup/v3.json.gz')).toString('utf8');
		const dir = mkdtempSync(join(tmpdir(), 'cashier-backup-'));
		try {
			const path = join(dir, 'changed.json.gz');
			writeFileSync(path, gzipSync(text.replace('Sample phone', 'Another phone')));
			const run = readAt(path);

			expect(run.status).toBe(2);
			expect(run.err).toContain('the signature is wrong');
			expect(JSON.parse(run.out).signature).toMatch(/^WRONG/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('opens an encrypted file, and hides its credentials unless told to show them', () => {
		const hidden = read('v3.json.gz.enc', [], `${PASSPHRASE}\n`);

		expect(hidden.status, hidden.err).toBe(0);
		expect(hidden.out).toContain('Sample Grocer');
		expect(hidden.out).not.toContain('sample-dav-password');
		expect(hidden.out).not.toContain(PASSPHRASE);

		const shown = readJson('v3.json.gz.enc', ['--credentials'], `${PASSPHRASE}\n`);

		expect(shown.credentials['device:webdav-settings'].password).toBe('sample-dav-password');
		expect(shown.credentials['device:securityKey']).toBe(PASSPHRASE);
	});

	it('says so for a wrong key', () => {
		const run = read('v3.json.gz.enc', [], 'not the security key\n');

		expect(run.status).toBe(1);
		expect(run.err).toContain('Wrong security key');
		expect(run.out).toBe('');
	});
});
