/*
    Helpers for integration tests that need the demo book the way the app's
    ledger worker loads it: the fixture files under `cashier-demo/` in OPFS,
    plus the device working set folded in via a virtual root-level
    `cashier.bean` include (mirrors loadFromFiles in ledger.worker.ts).
*/
import { DEMO_DIR, DEVICE_XACTS_FILE } from '#lib/constants';
import { demoFixtures } from './demoFixtures';

/**
 * Builds the `files` map + entry point for `queryMultiFile`/`createLedger`
 * equivalent to the app running on the demo book with the given working-set
 * (device journal) source.
 */
export function demoLedgerFiles(workingSetSource = ''): {
	files: Record<string, string>;
	entry: string;
} {
	const files: Record<string, string> = {};
	for (const [name, text] of Object.entries(demoFixtures)) {
		files[`${DEMO_DIR}/${name}`] = text;
	}
	files[DEVICE_XACTS_FILE] = workingSetSource;
	const entry = `${DEMO_DIR}/book.bean`;
	// include paths resolve relative to the including file's directory
	files[entry] = `${files[entry]}\n\ninclude "../${DEVICE_XACTS_FILE}"\n`;
	return { files, entry };
}

/** The demo fixture files keyed by OPFS-relative path, as they sit in OPFS after demo activation. */
export function demoOpfsTree(): Record<string, string> {
	const tree: Record<string, string> = {};
	for (const [name, text] of Object.entries(demoFixtures)) {
		tree[`${DEMO_DIR}/${name}`] = text;
	}
	return tree;
}
