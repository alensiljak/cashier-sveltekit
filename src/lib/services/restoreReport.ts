/** The words for what a restore can hold and what it did, for the restore screen. */
import type { BackupSection, RestoreResult, StoreSection } from '#lib/services/backup';

export const SECTION_LABELS: Record<BackupSection, { title: string; hint: string }> = {
	settings: { title: 'Shared settings', hint: 'the settings your devices share' },
	workingSet: { title: 'Working set', hint: 'the new transactions' },
	scx: { title: 'Scheduled transactions', hint: '' },
	device: { title: 'This device', hint: 'device settings, sync setup, trusted devices' },
	credentials: { title: 'Credentials', hint: 'passwords, keys and tokens' }
};

export const CREDENTIAL_NAMES: Record<string, string> = {
	webdav: 'WebDAV',
	s3: 'S3',
	ice: 'TURN servers',
	proxy: 'HTTP proxy',
	mistral: 'Mistral',
	aware: 'Aware Super',
	scalable: 'Scalable Capital',
	enableBanking: 'Enable Banking',
	enableBankingSessions: 'Enable Banking sessions',
	ibkrFlex: 'IBKR Flex',
	securityKey: 'Security key'
};

const FIELD_NAMES: Record<string, string> = {
	'webdav.password': 'WebDAV password',
	's3.accessKeyId': 'S3 access key ID',
	's3.secretAccessKey': 'S3 secret access key'
};

const STORE_SECTIONS: StoreSection[] = ['workingSet', 'scx'];

/**
 * What to tell the user after loading several sections at once, onto a device that had none of
 * them, or after restoring This device and the credentials.
 *
 * @param peersInFile How many trusted devices the source holds.
 */
export function describeRestore(result: RestoreResult, peersInFile = 0): string[] {
	const out: string[] = [];
	if (result.restored.length > 0) {
		const names = result.restored.map((s) => SECTION_LABELS[s].title.toLowerCase());
		out.push(`Restored: ${names.join(', ')}.`);
	}
	for (const section of STORE_SECTIONS) {
		const outcome = result.stores[section];
		if (outcome) out.push(`${SECTION_LABELS[section].title}: ${outcome.added} record(s) added.`);
	}
	if (result.secrets === 'wrong-passphrase' || result.secrets === 'skipped') {
		const why =
			result.secrets === 'skipped' ? 'no passphrase was entered' : 'the passphrase did not fit';
		out.push(
			`The credentials were not restored: ${why}. Open the file again and enter the right passphrase to get them.`
		);
	}
	if (result.securityKeyKept) {
		out.push(
			"This device's security key was kept: the file holds another one. To use that one, change the key in Settings."
		);
	}
	if (result.unmatched) {
		out.push(
			'Some credentials of this older file were not restored, as they belong to connections this device does not have. Restore This device with them.'
		);
	}
	if (result.notificationsOff) {
		out.push('Notifications stay off until you allow them: turn them on in Settings.');
	}
	if (result.missing.length > 0) {
		out.push(
			'Still to enter (the pages mark them as required): ' +
				result.missing.map((id) => FIELD_NAMES[id] ?? id).join(', ') +
				'.'
		);
	}
	if (result.restored.includes('device')) {
		if (peersInFile > 0) {
			out.push(
				'Trusted devices were restored, but the others do not know this device yet: pair it with one of them (Peer Sync → invite) and the rest are asked to approve it.'
			);
		}
		out.push(
			'Pick the import and export folders again on their pages (the browser does not keep access to folders).'
		);
	}
	return out;
}
