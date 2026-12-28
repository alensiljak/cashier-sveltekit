<script lang="ts">
	/**
	 * "Add a device": shows the invite code and lists the devices that used it. Approving one
	 * is what authenticates it, so the name and fingerprint it shows are what to check. What to send
	 * it is chosen here, and approving asks for the security key. A code works once and expires after
	 * ten minutes (see sync/pairing.svelte.ts). The code is the token of the invite link; the link
	 * is there for sharing.
	 */
	import { onDestroy, onMount } from 'svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import { listSendable, SYNC_CONNECTIONS } from '#lib/services/joinData';
	import { CREDENTIAL_NAMES } from '#lib/services/restoreReport';
	import { InviteSession } from '#lib/sync/pairing.svelte';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import type { PeerPresence } from '#lib/sync/peerPresence.svelte';
	import Notifier from '#lib/utils/notifier';

	let { presence, onclose }: { presence: PeerPresence; onclose: () => void } = $props();

	// svelte-ignore state_referenced_locally
	const session = new InviteSession(presence);
	let now = $state(Date.now());
	let copied = $state(false);
	let busy = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	/** What there is to send besides the security key. */
	let sendable = $state<string[]>([]);
	/** The sync connections are chosen at first, other credentials are not. */
	let chosen = $state<string[]>([]);
	/** The device being approved, while the security key is asked for. */
	let approving = $state<string | null>(null);

	let secondsLeft = $derived(Math.max(0, Math.ceil((session.expiresAt - now) / 1000)));
	let clock = $derived(
		`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`
	);
	let canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

	onMount(() => {
		timer = setInterval(() => (now = Date.now()), 1000);
		void session.start(location.origin);
		void listSendable()
			.then((labels) => {
				sendable = labels;
				chosen = labels.filter((l) => SYNC_CONNECTIONS.includes(l));
			})
			.catch((e) => Notifier.error(`Could not read the connections: ${e}`));
	});

	onDestroy(() => {
		clearInterval(timer);
		void session.close();
	});

	let code = $derived(session.link.slice(session.link.indexOf('#') + 1));

	async function copy() {
		try {
			await navigator.clipboard.writeText(code);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			Notifier.error('Could not copy. Select the code and copy it by hand.');
		}
	}

	async function share() {
		try {
			await navigator.share({ title: 'Cashier invite', url: session.link });
		} catch {
			// Cancelled.
		}
	}

	async function onKey(securityKey: string | undefined) {
		const trysteroId = approving;
		approving = null;
		if (securityKey === undefined || !trysteroId) return;
		busy = true;
		try {
			await session.approve(trysteroId, { connections: [...chosen], securityKey });
			// Meet the new device in the group's room right away.
			if (session.status === 'approved') {
				Notifier.success(`Paired with "${session.approvedName}"`);
				await peerConnection.connect();
			}
		} catch (e) {
			Notifier.error(e instanceof Error ? e.message : String(e));
		} finally {
			busy = false;
		}
	}
</script>

<div class="modal modal-open">
	<div class="modal-box">
		<h3 class="text-lg font-bold">Add a device</h3>

		{#if session.status === 'starting' || session.status === 'idle'}
			<p class="py-4 text-sm opacity-70">
				<span class="loading loading-spinner loading-sm"></span> Preparing the invite…
			</p>
		{:else if session.status === 'waiting'}
			<p class="py-2 text-sm opacity-70">
				On the other device, choose <strong>Join with invite code</strong> (on the welcome screen,
				or on <strong>Peer Sync</strong>) and paste this code. It works once and expires in
				<strong class="font-mono">{clock}</strong>.
			</p>
			<input
				type="text"
				readonly
				class="input input-bordered input-sm w-full font-mono text-xs"
				aria-label="Invite code"
				value={code}
				onfocus={(e) => e.currentTarget.select()}
			/>
			<div class="mt-2 flex gap-2">
				<button class="btn btn-primary btn-sm" onclick={copy}>
					{copied ? 'Copied' : 'Copy code'}
				</button>
				{#if canShare}<button class="btn btn-sm" onclick={share}>Share link…</button>{/if}
			</div>
			<p class="mt-1 text-xs opacity-50">A shared link opens in the device's default browser.</p>

			<h4 class="mt-4 text-sm font-semibold">Devices asking to join</h4>
			{#if session.candidates.length === 0}
				<p class="py-2 text-sm opacity-50">
					<span class="loading loading-dots loading-xs"></span> Waiting for a device to use the
					code…
				</p>
			{:else}
				<ul class="mt-2 space-y-2">
					{#each session.candidates as c (c.trysteroId)}
						<li class="bg-base-200 rounded-box p-3">
							<p class="flex items-baseline text-sm font-semibold">
								<DeviceLabel name={c.name} fingerprint={c.fingerprint} />
							</p>
							{#if c.issue}
								<p class="text-error mt-1 text-xs">
									This device uses a different key than the trusted device with the same ID. It
									cannot be approved.
								</p>
							{:else}
								<p class="mt-1 text-xs opacity-60">
									Approve only if this is the device you invited. Its name can be set by anyone.
								</p>
							{/if}
							<div class="mt-2 flex justify-end gap-2">
								<button
									class="btn btn-ghost btn-sm"
									disabled={busy}
									onclick={() => session.reject(c.trysteroId)}
								>
									Reject
								</button>
								<button
									class="btn btn-success btn-sm"
									disabled={busy || !!c.issue}
									onclick={() => (approving = c.trysteroId)}
								>
									Approve
								</button>
							</div>
						</li>
					{/each}
				</ul>
				<fieldset class="mt-3">
					<legend class="text-sm font-semibold">Send to the approved device</legend>
					<p class="text-xs opacity-60">
						Your security key, the trusted devices and the sync group are always sent.
					</p>
					{#each sendable as label (label)}
						<label class="mt-1 flex cursor-pointer items-center gap-2 text-sm">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								value={label}
								disabled={busy}
								bind:group={chosen}
							/>
							{CREDENTIAL_NAMES[label] ?? label}
						</label>
					{/each}
				</fieldset>
			{/if}
		{:else if session.status === 'approved'}
			<p class="text-success py-4 text-sm">
				"{session.approvedName}" is paired. It will find this device in the private room. Keep this
				app open if it loads its data from this device.
			</p>
		{:else if session.status === 'expired'}
			<p class="py-4 text-sm">This invite has expired. Close this and start a new one.</p>
		{:else if session.status === 'error'}
			<p class="text-error py-4 text-sm">{session.error || 'Could not set up the invite.'}</p>
		{/if}

		<div class="modal-action">
			<button class="btn" onclick={onclose}>
				{session.status === 'waiting' ? 'Cancel' : 'Close'}
			</button>
		</div>
	</div>
	<button class="modal-backdrop" aria-label="Close" onclick={onclose}></button>
</div>

{#if approving}
	<SecurityKeyDialog purpose="send it to the new device" onclose={onKey} />
{/if}
