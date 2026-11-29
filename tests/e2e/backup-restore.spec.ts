/*
    Backup and restore e2e.

    Downloads a real backup from /backup, restores a modified copy of it through
    the file input, and checks the restored data shows up in the app and in the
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

/** Selects a file on /backup. */
async function chooseFile(page: Page, content: string) {
	await open(page, '/sync/backup-file');
	await page.locator('#backupFile').setInputFiles({
		name: 'backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(content)
	});
}

const selection = (page: Page) => page.getByRole('group', { name: 'Restore selection' });

/** The Create Backup section, whose checkboxes share names with the restore selection's. */
const backupSection = (page: Page) =>
	page.locator('section', { hasText: 'Choose what to back up' });

/** The Restore button of the chosen file. */
const restoreButton = (page: Page) =>
	selection(page).getByRole('button', { name: 'Restore', exact: true });

/** The box that has to be ticked before a file of unverified origin can be restored. */
const acceptOrigin = (page: Page) => selection(page).getByLabel(/Restore it anyway/);

/** Selects an unsigned file on /backup and restores it, past its warning. */
async function restore(page: Page, content: string) {
	await chooseFile(page, content);
	await acceptOrigin(page).check();
	await restoreButton(page).click();
}

/** A downloaded file without its signature, which no longer fits once the file is changed. */
function unsigned(backup: BackupFile) {
	const { signature: _, ...rest } = backup as BackupFile & { signature?: unknown };
	return rest;
}

/** What the page reports after the list of `withScxList(…, [rent])` was added. */
const RENT_ADDED = 'Scheduled transactions: 1 added, 0 changed, 0 deleted.';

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

test('restoring a backup brings its data back, and the next backup contains it', async ({
	demoPage: page
}) => {
	const original = await downloadBackup(page);
	expect(payees(original)).not.toContain('E2E Rent');

	await restore(page, withScxList(original, [rent]));
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	// A list only adds: what was there is still there. Still on /backup, so the
	// next backup needs no new page load.
	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual([...payees(original), 'E2E Rent'].sort());
	expect(settingsOf(after)).toEqual(settingsOf(original));

	await page.goto('/scheduled-xacts');
	await expect(page.getByText('E2E Rent').first()).toBeVisible();
});

test('destroying a store on the restore page, then restoring, returns to the backup', async ({
	demoPage: page
}) => {
	const original = await downloadBackup(page);
	await restore(page, withScxList(original, [rent]));
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	await chooseFile(page, JSON.stringify(original));
	await selection(page)
		.getByRole('button', { name: /Destroy local scheduled transactions/ })
		.click();
	const dialog = page.getByRole('alertdialog');
	await dialog.getByLabel('I accept permanent loss').check();
	await dialog.getByRole('button', { name: 'Destroy', exact: true }).click();
	await expect(dialog).toBeHidden();

	// The file stays chosen.
	await expect(selection(page).getByText(/merged: would add [1-9]/)).toBeVisible();
	await restoreButton(page).click();
	await expect(page.getByText(/Scheduled transactions: \d+ added/)).toBeVisible();

	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual(payees(original).sort());
});

test('a new device can restore a backup from onboarding', async ({ page }) => {
	await page.goto('/onboarding');
	await page.getByRole('button', { name: 'Restore from backup' }).click();
	await expect(page).toHaveURL('/sync/backup-file');

	await page.locator('#backupFile').setInputFiles({
		name: 'backup.json',
		mimeType: 'application/json',
		buffer: Buffer.from(
			JSON.stringify({ version: 2, settings: [{ key: 'currency', value: '"EUR"' }], scx: [rent] })
		)
	});
	// Nothing says where the file comes from: it takes a decision to restore it.
	await expect(restoreButton(page)).toBeDisabled();
	await acceptOrigin(page).check();
	// The stores are new: there is nothing to destroy.
	await expect(selection(page).getByText(/merged: would add 1,/)).toBeVisible();
	await expect(selection(page).getByRole('button', { name: /Destroy local/ })).toBeHidden();
	await restoreButton(page).click();
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	// Onboarding is done: the app does not go back to it.
	await page.goto('/scheduled-xacts');
	await expect(page.getByText('E2E Rent').first()).toBeVisible();
	await expect(page).toHaveURL('/scheduled-xacts');
});

test('shared settings can be left out of a backup and of a restore', async ({ demoPage: page }) => {
	const original = await downloadBackup(page);

	const changed = settingsOf(original).slice(1);
	await chooseFile(
		page,
		JSON.stringify({ ...unsigned(original), version: 2, settings: changed, scx: [] })
	);
	await acceptOrigin(page).check();
	await selection(page).getByLabel('Shared settings').uncheck();
	await restoreButton(page).click();
	await expect(page.getByText('Restored from backup.json.')).toBeVisible();
	expect(settingsOf(await downloadBackup(page))).toEqual(settingsOf(original));

	// The restore selection may still be open and has a checkbox of the same name.
	await backupSection(page).getByLabel('Shared settings').uncheck();
	const without = parse((await download(page)).bytes);
	expect(without.settings).toBeUndefined();
	expect(without.scx).toBeDefined();
});

test('a signed backup needs no warning, and a changed one is refused', async ({
	demoPage: page
}) => {
	const original = await downloadBackup(page);

	await chooseFile(page, JSON.stringify(original));
	await expect(selection(page).getByText(/Signed by this device/)).toBeVisible();
	await expect(acceptOrigin(page)).toBeHidden();

	await chooseFile(page, JSON.stringify({ ...original, extra: true }));
	await expect(page.getByText(/signature of the file is wrong/)).toBeVisible();
	await expect(selection(page)).toBeHidden();
});

test('an invalid backup is rejected and existing data is kept', async ({ demoPage: page }) => {
	const original = await downloadBackup(page);
	await restore(page, withScxList(original, [rent]));
	await expect(page.getByText(RENT_ADDED)).toBeVisible();

	// A file that is not a backup is rejected when chosen, before anything can be restored,
	// and must not wipe what was just restored.
	await chooseFile(page, JSON.stringify({ hello: 'world' }));
	await expect(page.getByText(/Cannot restore, existing data was kept/)).toBeVisible();
	await expect(selection(page)).toBeHidden();

	const after = await downloadBackup(page);
	expect(payees(after).sort()).toEqual([...payees(original), 'E2E Rent'].sort());
	expect(settingsOf(after)).toEqual(settingsOf(original));
});

test('an encrypted backup is opened with its passphrase, then restored', async ({
	demoPage: page
}) => {
	const passphrase = 'e2e backup passphrase';
	await page.goto('/sync/backup-file');
	await page.getByLabel('With another passphrase').check();
	await page.getByPlaceholder(/Passphrase for this file/).fill(passphrase);
	await page.getByPlaceholder('Passphrase again').fill(passphrase);
	const { name, bytes } = await download(page);
	expect(name).toMatch(/\.json\.gz\.enc$/);

	// The name does not matter: the app goes by the content.
	await page.locator('#backupFile').setInputFiles({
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
	await expect(selection(page).getByText('compressed, encrypted')).toBeVisible();
	await restoreButton(page).click();
	await expect(page.getByText('Restored from renamed.bin.')).toBeVisible();
});
