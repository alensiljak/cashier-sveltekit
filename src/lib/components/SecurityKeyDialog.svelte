<script lang="ts">
	/**
	 * Asks for the security key, used before a sensitive operation (doc/backup.md#security-key):
	 * exporting credentials, changing a connection's address, changing the key itself. When no key
	 * is set yet, it helps set the first one instead — "The user sets or enters it when it first
	 * protects something."
	 */
	import { onMount } from 'svelte';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import {
		hasSecurityKey,
		MIN_SECURITY_KEY_LENGTH,
		setSecurityKey,
		verifySecurityKey
	} from '#lib/services/securityKey';

	interface Props {
		/** What the key is needed for, shown in the dialog, e.g. "export your credentials". */
		purpose: string;
		/**
		 * Always ask for a new key, even when one is set already (changing it). `currentKey` must
		 * then be the key already verified, as replacing a saved key needs the current one too.
		 */
		requireNew?: boolean;
		currentKey?: string;
		/** `undefined` on cancel; the key (just entered, or just set) otherwise. */
		onclose: (key: string | undefined) => void;
	}

	let { purpose, requireNew = false, currentKey, onclose }: Props = $props();

	let mode = $state<'loading' | 'enter' | 'set'>('loading');
	let key = $state('');
	let confirm = $state('');
	let error = $state('');
	let busy = $state(false);

	onMount(async () => {
		mode = requireNew || !(await hasSecurityKey()) ? 'set' : 'enter';
	});

	async function submit() {
		error = '';
		if (mode === 'enter') {
			if (!key) return;
			busy = true;
			try {
				if (!(await verifySecurityKey(key))) {
					error = 'Wrong security key.';
					return;
				}
				onclose(key);
			} finally {
				busy = false;
			}
			return;
		}
		if (key.length < MIN_SECURITY_KEY_LENGTH) {
			error = `At least ${MIN_SECURITY_KEY_LENGTH} characters.`;
			return;
		}
		if (key !== confirm) {
			error = 'The two entries do not match.';
			return;
		}
		busy = true;
		try {
			await setSecurityKey(key, currentKey);
			onclose(key);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}
</script>

<div class="modal modal-open" role="dialog" aria-labelledby="security-key-title">
	<div class="modal-box space-y-3">
		<h3 id="security-key-title" class="flex items-center gap-2 text-lg font-bold">
			<KeyRound size={22} />
			{#if mode === 'set'}
				{requireNew ? 'Set a new security key' : 'Set a security key'}
			{:else}
				Enter your security key
			{/if}
		</h3>

		{#if mode === 'loading'}
			<span class="loading loading-spinner loading-sm"></span>
		{:else}
			<p class="text-sm">
				{#if mode === 'set'}
					Needed to {purpose}. It belongs in a password manager: a forgotten key cannot be
					recovered.
				{:else}
					Needed to {purpose}.
				{/if}
			</p>

			<form
				class="space-y-2"
				onsubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<input
					type="password"
					autocomplete="off"
					class={['input input-bordered w-full', { 'input-error': !!error }]}
					placeholder={
						mode === 'set' ? `At least ${MIN_SECURITY_KEY_LENGTH} characters` : 'Security key'
					}
					bind:value={key}
				/>
				{#if mode === 'set'}
					<input
						type="password"
						autocomplete="off"
						class={['input input-bordered w-full', { 'input-error': !!error }]}
						placeholder="Enter it again"
						bind:value={confirm}
					/>
				{/if}
				{#if error}<p class="text-error text-sm">{error}</p>{/if}

				<div class="modal-action">
					<button type="button" class="btn" onclick={() => onclose(undefined)} disabled={busy}>
						Cancel
					</button>
					<button type="submit" class="btn btn-primary" disabled={busy || !key}>
						{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
						{mode === 'set' ? 'Set key' : 'Continue'}
					</button>
				</div>
			</form>
		{/if}
	</div>
</div>
