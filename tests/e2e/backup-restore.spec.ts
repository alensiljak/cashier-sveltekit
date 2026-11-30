/*
    Backup and restore e2e.

    Downloads a real backup from /sync/backup-file, restores a modified copy of it
    on /sync/restore, and checks the restored data shows up in the app and in the
    next backup. Also checks that an invalid file is rejected without touching
    the existing data.

    Files are encrypted unless that is switched off, which most tests do, to read
    and change what was downloaded. Downloads are signed: a changed copy has its
    signature removed, and a file without one is restored only past a warning.
*/
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import * as Y from 'yjs';
import { expect, test } from './fixtures';

interface BackupFile {
	version: number;
	/** The shared settings' Yjs state, base64. */
	settings: string;
	/** The scheduled transactions' Yjs state, base64. */
	scx: string;
}

const rent = {
	nextDate: '2030-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: {
		date: '2030-01-01',
		payee: 'E2E Rent',
		flag: '*',
		meta: {},
		postings: [
			{ account: 'Expenses:Rent', amount: 500, currency: 'EUR' },
			{ account: 'Assets:Bank:Checking', currency: 'EUR' }
		]
	}
};

/** Clicks Backup and returns the downloaded file. */
async function download(page: Page) {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Backup', exact: true }).click()
	]);
	return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) };
}

const parse = (bytes: Buffer): BackupFile => JSON.parse(gunzipSync(bytes).toString('utf8'));

/** Goes to a page unless the app is already on it; every full load re-initializes the WASM ledger. */
async function open(page: Page, url: string) {
	if (!page.url().endsWith(url)) await page.goto(url);
}

/** Downloads an unencrypted backup on /backup and returns the parsed file. */
async function downloadBackup(page: Page): Promise<BackupFile> {
	await open(page, '/sync/backup-file');
	await page.getByLabel('Encrypt the file').uncheck();
	const { name, bytes } = await download(page);
	expect(name).toMatch(/^cashier-backup_\d{4}-\d\d-\d\d_\d{6}\.json\.gz$/);
	return parse(bytes);
}

/** Selects a file on /sync/restore, closing the one that is open. */
async function chooseFile(page: Page, content: string) {
	await open(page, '/sync/restore');
	const close = page.getByRole('button', { name: 'Close', exact: true });
	if (await close.isVisible()) await close.click();
	await page.locator('#restore-file').setInputFiles({
		name: 'backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(content)
	});
}

/** The box that has to be ticked before a file of unverified origin can be restored. */
const acceptOrigin = (page: Page) => page.getByLabel(/Restore it anyway/);

/** Opens an unsigned file past its warning, and brings back what it adds to the schedule. */
async function bringBackScx(page: Page, content: string) {
	await chooseFile(page, content);
	await acceptOrigin(page).check();
	await page.getByRole('tab', { name: 'Scheduled transactions' }).click();
	await page.getByLabel('Select all added and changed').check();
	await page.getByRole('button', { name: 'Bring back selected' }).click();
}
/** A downloaded file without its signature, which no longer fits once the file is changed. */
function unsigned(backup: BackupFile) {
	const { signature: _, ...rest } = backup as BackupFile & { signature?: unknown };
	return rest;
}

/** What the page reports after the list of `withScxList(…, [rent])` was brought back. */
const RENT_ADDED = 'Brought back 1 added, 0 changed, 0 deleted.';
/** The records of one of the Yjs states in a backup. */
function records<T>(state: string, map: string): T[] {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, Buffer.from(state, 'base64'));
	return [...doc.getMap<T>(map).values()];
}

const settingsOf = (backup: BackupFile) =>
	records<{ key: string; value: string }>(backup.settings, 'settings').sort((a, b) =>
		a.key.localeCompare(b.key)
	);

/** A copy of `backup` as an older file, which holds lists in place of saved states. */
const withScxList = (backup: BackupFile, list: unknown[]) =>
	JSON.stringify({ ...unsigned(backup), version: 2, settings: settingsOf(backup), scx: list });

const payees = (backup: BackupFile) =>
	records<{ transaction?: { payee?: string } }>(backup.scx, 'scx').map((s) => s.transaction?.payee);

test('a downloaded backup contains the demo settings', async ({ demoPage: page }) => {
	const backup = await downloadBackup(page);

	expect(settingsOf(backup).length).toBeGreaterThan(0);
	expect(settingsOf(backup).every((s) => typeof s.key === 'string')).toBe(true);
	expect(payees(backup).length).toBeGreaterThan(0);
});

test('bringing back an entry of a backup, and the next backup contains it', async ({
	demoPage: page
}) => {
	const original = await downloadBackup(page);
	expect(payees(original)).not.toContain('E2E Rent');

	await bringBackScx(page, withScxList(original, [rent]));
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	// A list only adds: what was there is still there.
	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual([...payees(original), 'E2E Rent'].sort());
	expect(settingsOf(after)).toEqual(settingsOf(original));

	await page.goto('/scheduled-xacts');
	await expect(page.getByText('E2E Rent').first()).toBeVisible();
});

test('destroy and load returns a store to the backup', async ({ demoPage: page }) => {
	const original = await downloadBackup(page);
	await bringBackScx(page, withScxList(original, [rent]));
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	await chooseFile(page, JSON.stringify(original));
	await page.getByRole('tab', { name: 'Scheduled transactions' }).click();
	await page.getByRole('button', { name: /Destroy and load this instead/ }).click();
	const dialog = page.getByRole('alertdialog');
	await dialog.getByLabel('I accept permanent loss').check();
	await dialog.getByRole('button', { name: 'Destroy', exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByText('Nothing differs from this device.')).toBeVisible();

	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual(payees(original).sort());
});

test('a new device can load a backup from onboarding', async ({ page }) => {
	await page.goto('/onboarding');
	await page.getByRole('button', { name: 'Restore from backup' }).click();
	await expect(page).toHaveURL('/sync/restore');

	await page.locator('#restore-file').setInputFiles({
		name: 'backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(
			JSON.stringify({ version: 2, settings: [{ key: 'currency', value: '"EUR"' }], scx: [rent] })
		)
	});
	const initializeAll = page.getByRole('button', { name: 'Initialize all' });
	// Nothing says where the file comes from: it takes a decision to restore it.
	await expect(initializeAll).toBeDisabled();
	await acceptOrigin(page).check();
	await initializeAll.click();
	await expect(page.getByTestId('restore-report')).toContainText(
		'Restored: shared settings, scheduled transactions.'
	);
	// The device has data now.
	await expect(initializeAll).toBeHidden();

	// Onboarding is done: the app does not go back to it.
	await page.goto('/scheduled-xacts');
	await expect(page.getByText('E2E Rent').first()).toBeVisible();
	await expect(page).toHaveURL('/scheduled-xacts');
});

test('shared settings can be left out of a backup', async ({ demoPage: page }) => {
	await open(page, '/sync/backup-file');
	await page.getByLabel('Encrypt the file').uncheck();
	await page.getByLabel('Shared settings').uncheck();
	const without = parse((await download(page)).bytes);
	expect(without.settings).toBeUndefined();
	expect(without.scx).toBeDefined();
});

test('a signed backup needs no warning, and a changed one is refused', async ({
	demoPage: page
}) => {
	const original = await downloadBackup(page);

	await chooseFile(page, JSON.stringify(original));
	await expect(page.getByText(/Signed by this device/)).toBeVisible();
	await expect(acceptOrigin(page)).toBeHidden();

	await chooseFile(page, JSON.stringify({ ...original, extra: true }));
	await expect(page.getByText(/signature of the file is wrong/)).toBeVisible();
	await expect(page.getByRole('tablist')).toBeHidden();
});

test('an invalid backup is rejected and existing data is kept', async ({ demoPage: page }) => {
	const original = await downloadBackup(page);

	// Rejected when chosen, before anything can be restored.
	await chooseFile(page, JSON.stringify({ hello: 'world' }));
	await expect(page.getByText(/Cannot open this file/)).toBeVisible();
	await expect(page.getByRole('tablist')).toBeHidden();

	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual(payees(original).sort());
	expect(settingsOf(after)).toEqual(settingsOf(original));
});

test('an encrypted backup is opened with its passphrase', async ({ demoPage: page }) => {
	const passphrase = 'e2e backup passphrase';
	await page.goto('/sync/backup-file');
	await page.getByLabel('With another passphrase').check();
	await page.getByPlaceholder(/Passphrase for this file/).fill(passphrase);
	await page.getByPlaceholder('Passphrase again').fill(passphrase);
	const { name, bytes } = await download(page);
	expect(name).toMatch(/\.json\.gz\.enc$/);

	// The name does not matter: the app goes by the content.
	await page.goto('/sync/restore');
	await page.locator('#restore-file').setInputFiles({
		name: 'renamed.bin',
		mimeType: 'application/octet-stream',
		buffer: bytes
	});
	const locked = page.getByRole('form', { name: 'Encrypted file' });
	await locked.getByLabel(/Encrypted with a passphrase/).fill('not the passphrase');
	await locked.getByRole('button', { name: 'Open' }).click();
	await expect(page.getByText(/Wrong passphrase/)).toBeVisible();

	await locked.getByLabel(/Encrypted with a passphrase/).fill(passphrase);
	await locked.getByRole('button', { name: 'Open' }).click();
	await expect(page.getByRole('heading', { name: 'renamed.bin' })).toBeVisible();
	await expect(page.getByText(/compressed,\s+encrypted/)).toBeVisible();
});
