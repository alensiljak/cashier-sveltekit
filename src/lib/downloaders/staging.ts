import { CASHIER_DATA_DIR } from '#lib/constants';
import { deleteFile, listFileTree, readFile, saveFile } from '#lib/utils/opfslib';

/**
 * Downloaded reports are kept in OPFS under `.cashier/downloads/<provider>/`, so an
 * import that failed or was abandoned can be retried without asking the provider again.
 * `.cashier/` is excluded from ledger export and scan.
 */

export const DOWNLOADS_DIR = `${CASHIER_DATA_DIR}/downloads`;
/** Newest files kept per provider. */
export const KEEP_REPORTS = 10;

export interface StagedReport {
	/** File name, e.g. `ibkr-flex-2026-12-06.xml`. */
	name: string;
	/** OPFS path. */
	path: string;
	lastModified: number;
}

function folder(provider: string): string {
	if (!/^[a-z0-9-]+$/.test(provider)) throw new Error(`Invalid provider folder "${provider}".`);
	return `${DOWNLOADS_DIR}/${provider}`;
}

function safeName(name: string): string {
	if (!/^[\w.-]+$/.test(name) || name.startsWith('.'))
		throw new Error(`Invalid file name "${name}".`);
	return name;
}

/** Saves a report (a same-named one is replaced), then drops all but the newest `KEEP_REPORTS`. */
export async function stageReport(
	provider: string,
	name: string,
	text: string
): Promise<StagedReport> {
	const path = `${folder(provider)}/${safeName(name)}`;
	await saveFile(path, text);
	const all = await listStagedReports(provider);
	await Promise.all(all.slice(KEEP_REPORTS).map((r) => deleteFile(r.path)));
	return all.find((r) => r.path === path) ?? { name, path, lastModified: Date.now() };
}

/** Newest first. */
export async function listStagedReports(provider: string): Promise<StagedReport[]> {
	const prefix = `${folder(provider)}/`;
	const entries = await listFileTree();
	return entries
		.filter((e) => e.kind === 'file' && e.path.startsWith(prefix))
		.map((e) => ({ name: e.name, path: e.path, lastModified: e.lastModified ?? 0 }))
		.sort((a, b) => b.lastModified - a.lastModified || b.name.localeCompare(a.name));
}

export async function readStagedReport(report: StagedReport): Promise<string> {
	const text = await readFile(report.path);
	if (text === undefined) throw new Error(`The saved report ${report.name} is gone.`);
	return text;
}
