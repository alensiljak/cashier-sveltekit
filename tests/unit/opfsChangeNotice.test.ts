import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	notifyOpfsChanged,
	watchOpfsChanges,
	OPFS_CHANGED_CHANNEL
} from '../../src/lib/services/opfsChangeNotice';

describe('opfsChangeNotice', () => {
	const stops: Array<() => void> = [];
	afterEach(() => {
		stops.splice(0).forEach((s) => s());
	});

	it('notifies watchers when a .bean file changes', async () => {
		const onChanged = vi.fn();
		stops.push(watchOpfsChanges(onChanged));

		notifyOpfsChanged('main.bean');

		await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
	});

	it('ignores files that are not .bean', async () => {
		const onChanged = vi.fn();
		stops.push(watchOpfsChanges(onChanged));
		const probe = new BroadcastChannel(OPFS_CHANGED_CHANNEL);
		const probed = vi.fn();
		probe.onmessage = probed;
		stops.push(() => probe.close());

		notifyOpfsChanged('cache.bin', 'settings.toml');
		notifyOpfsChanged('after.bean');

		await vi.waitFor(() => expect(probed).toHaveBeenCalledTimes(1));
		expect(onChanged).toHaveBeenCalledTimes(1);
	});

	it('stops notifying after the watcher is closed', async () => {
		const onChanged = vi.fn();
		const stop = watchOpfsChanges(onChanged);
		stop();
		const probe = new BroadcastChannel(OPFS_CHANGED_CHANNEL);
		const probed = vi.fn();
		probe.onmessage = probed;
		stops.push(() => probe.close());

		notifyOpfsChanged('a.bean');

		await vi.waitFor(() => expect(probed).toHaveBeenCalled());
		expect(onChanged).not.toHaveBeenCalled();
	});
});
