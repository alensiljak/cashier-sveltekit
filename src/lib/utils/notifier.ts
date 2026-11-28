/**
 * Displays a message to the user.
 */
import { toaster } from '../toaster-svelte';

const Notifier = {
	init() {
		// No initialization required for DaisyUI toaster
	},
	notify(
		message: string,
		type: 'info' | 'error' | 'success' | undefined
		// title: string | undefined = undefined
	) {
		switch (type) {
			case 'success':
				toaster.success(message);
				break;
			case 'error':
				toaster.error(message);
				break;
			case 'info':
			default:
				toaster.info(message);
				break;
		}
	},

	success(message: string, action?: { label: string; onclick: () => void }, duration?: number) {
		toaster.success(message, action, duration);
	},
	error(message: string, action?: { label: string; onclick: () => void }, duration?: number) {
		toaster.error(message, action, duration);
	},
	info(message: string) {
		toaster.info(message);
	},
	warning(message: string) {
		toaster.warning(message);
	}
};

export default Notifier;
