import { getImporter } from '#lib/importers';
import { savePendingImport } from '#lib/importers/pendingImport';
import { listStagedReports, readStagedReport, stageReport, type StagedReport } from '../staging';
import { DownloadError, type DownloadEnv } from '../types';
import { downloadFlexReport, type IbkrFlexRange, type IbkrFlexSecrets } from './flexDownload';

const PROVIDER = 'ibkr';
const IMPORTER_ID = 'ibkr';

/**
 * Hands a report to the review screen. Nothing reaches the ledger from here; the review
 * screen is the only way in. Throws if the text is not something the IBKR importer reads.
 */
export function openForReview(fileName: string, text: string): void {
	if (!getImporter(IMPORTER_ID)?.identify(text)) {
		throw new DownloadError(
			'That is not an IBKR Flex Query report. Check that the query is set to XML output.'
		);
	}
	savePendingImport({ importerId: IMPORTER_ID, fileName, text });
}

/** Downloads the report, saves it in the staging folder and opens it for review. */
export async function downloadAndReview(
	secrets: IbkrFlexSecrets,
	range: IbkrFlexRange,
	env: DownloadEnv = {}
): Promise<StagedReport> {
	const report = await downloadFlexReport(secrets, range, env);
	// Checked before staging, so a wrong answer does not push a good report out of the folder.
	openForReview(report.filename, report.text);
	return stageReport(PROVIDER, report.filename, report.text);
}

export const listSavedReports = () => listStagedReports(PROVIDER);

/** Opens a saved report for review, without contacting IBKR. */
export async function reviewSavedReport(report: StagedReport): Promise<void> {
	openForReview(report.name, await readStagedReport(report));
}
