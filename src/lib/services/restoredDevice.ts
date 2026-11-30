/**
 * Releases the device a backup was restored from, as earlier versions recorded it.
 *
 * Those kept its ID as `previousDeviceId`, held by `previousDeviceHeld` until a person said whether
 * it was lost, and then merged and deleted its sync files. A restore records nothing now: the old
 * device is an ordinary one, and the user trusts or removes it on the Devices page (see "The device
 * a backup was made on" in doc/backup.md). A record still held is released, so that nothing of that
 * device is read as this one's own or retired.
 */
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';

export async function releaseRestoredDevice(): Promise<void> {
	if (!(await deviceSettings.get<boolean>(DeviceSettingKeys.previousDeviceHeld))) return;
	// The ID first: with the hold gone and the ID still there, a sync would retire it.
	await deviceSettings.set(DeviceSettingKeys.previousDeviceId, '');
	await deviceSettings.set(DeviceSettingKeys.previousDeviceHeld, false);
}
