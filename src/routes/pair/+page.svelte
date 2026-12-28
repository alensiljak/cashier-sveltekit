<script lang="ts">
	/**
	 * Opens an invite link (`/pair#<invite>`), or takes a pasted invite code: joins the inviter's
	 * one-use room, waits for the inviter to approve this device, then joins the inviter's sync group
	 * and takes over what was sent. A new device is set up here too, without going through
	 * onboarding first. See sync/pairing.svelte.ts.
	 */
	import { onDestroy, onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import JoinedSources from '#lib/components/JoinedSources.svelte';
	import { finishInitialization } from '#lib/data/initializer';
	import appService from '#lib/services/appService';
	import { CREDENTIAL_NAMES } from '#lib/services/restoreReport';
	import { syncOptions } from '#lib/services/syncOptions.svelte';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import { deviceIdFromPublicKey, formatFingerprint } from '#lib/sync/deviceKey';
	import { parseInvite, type InvitePayload, type InviteParseResult } from '#lib/sync/invite';
	import { JoinSession } from '#lib/sync/pairing.svelte';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import Notifier from '#lib/utils/notifier';

	const presence = peerConnection.presence;

	type Problem = Extract<InviteParseResult, { ok: false }>['reason'];

	let ready = $state(false);
	let problem = $state<Problem | ''>('');
	let invite = $state<InvitePayload | null>(null);
	let session = $state<JoinSession | null>(null);
	let myFingerprint = $state('');
	let reconnected = $state(false);
	/** The stores are there, so data can be loaded into them. */
	let canLoad = $state(false);
	/** Nothing was set up on this device yet. */
	let newDevice = $state(false);
	let pasted = $state('');

	let replacesGroup = $derived(presence.isInGroup);

	function read(text: string) {
		const result = parseInvite(text);
		if (result.ok) {
			invite = result.payload;
			problem = '';
		} else problem = result.reason;
	}

	onMount(async () => {
		newDevice = !(await (await getXactStore()).isInitialized());
		await peerConnection.ensureInit();
		myFingerprint = formatFingerprint(
			await deviceIdFromPublicKey((await presence.getKey()).publicKey)
		);
		if (location.hash.length > 1) read(location.hash);
		ready = true;
	});

	onDestroy(() => {
		void session?.close();
	});

	async function join() {
		if (!invite) return;
		session = new JoinSession(presence, invite);
		await session.start();
	}

	/** Empty stores, as onboarding makes them. Only once approved: until then nothing is set up. */
	async function setUpNewDevice() {
		if (!newDevice) return;
		await appService.initializeXactStore();
		await finishInitialization();
	}

	// The group secret has changed: rejoin the room it names.
	$effect(() => {
		if (session?.status !== 'approved' || reconnected) return;
		reconnected = true;
		void (async () => {
			try {
				await setUpNewDevice();
				canLoad = true;
				await syncOptions.load();
				if (presence.isInRoom) await peerConnection.rescan();
				else await peerConnection.connect();
				Notifier.success(`Paired with "${session?.inviterName}"`);
			} catch (e) {
				Notifier.error('Paired, but could not connect: ' + (e as Error).message);
			}
		})();
	});
</script>

{#snippet leave()}
	{#if newDevice}
		<a href="/onboarding" class="btn btn-ghost btn-sm">Back to the start</a>
	{:else}
		<a href="/sync/peer" class="btn btn-sm">Go to Peer Sync</a>
	{/if}
{/snippet}

<main class="flex h-full flex-col">
	<Toolbar title="Join a device" />

	<section class="flex-1 touch-pan-y space-y-3 overflow-y-auto p-4">
		{#if !ready}
			<p class="text-sm opacity-60"><span class="loading loading-spinner loading-sm"></span></p>
		{:else if !invite}
			<form
				class="card bg-base-200 shadow-sm"
				onsubmit={(e) => {
					e.preventDefault();
					read(pasted);
				}}
			>
				<div class="card-body gap-2 p-4">
					<h2 class="card-title text-sm">
						{problem === 'expired' ? 'This invite has expired' : 'Join with invite code'}
					</h2>
					<p class="text-sm opacity-70">
						On a device that has your data, open <strong>Peer Sync</strong> and choose
						<strong>Add a device</strong>, or <strong>Start a new sync group</strong>. Paste the
						code here.
					</p>
					<input
						type="text"
						class={['input input-bordered w-full', { 'input-error': !!problem }]}
						placeholder="Paste invite code or link"
						aria-label="Invite code"
						autocomplete="off"
						spellcheck="false"
						bind:value={pasted}
					/>
					{#if problem}
						<p class="text-error text-xs">
							{#if problem === 'expired'}
								An invite works for ten minutes. Ask for a new one.
							{:else if problem === 'unsupported'}
								This invite needs a newer version of Cashier.
							{:else}
								This is not an invite code.
							{/if}
						</p>
					{/if}
					<div class="flex gap-2">
						<button type="submit" class="btn btn-primary btn-sm" disabled={!pasted.trim()}>
							Continue
						</button>
						{@render leave()}
					</div>
				</div>
			</form>
		{:else if !session || session.status === 'idle'}
			<div class="card bg-base-200 shadow-sm">
				<div class="card-body gap-3 p-4">
					<h2 class="card-title text-sm">Join this device to a sync group</h2>
					<p class="flex items-baseline text-sm">
						<span class="opacity-70">Invited by&nbsp;</span>
						<DeviceLabel name={invite.name} fingerprint={formatFingerprint(invite.fingerprint)} />
					</p>
					<p class="text-xs opacity-60">
						The other device will ask you to approve this device by name and fingerprint. It then
						sends its security key, trusted devices and the connections chosen there. Join only if
						you expected this invite.
					</p>
					{#if replacesGroup}
						<p class="text-warning text-xs">
							This device is in sync group <span class="font-mono">{presence.groupId}</span>.
							Joining moves it to the group of "{invite.name}"; to sync with the devices of the old
							group again, they have to join the new one.
						</p>
					{/if}
					<div class="flex gap-2">
						<button class="btn btn-primary btn-sm" onclick={join}>Join</button>
						{@render leave()}
					</div>
				</div>
			</div>
		{:else}
			<div class="card bg-base-200 shadow-sm">
				<div class="card-body gap-2 p-4">
					{#if session.status === 'connecting'}
						<p class="text-sm">
							<span class="loading loading-spinner loading-sm"></span> Looking for "{
								session.inviterName
							}"…
						</p>
						<p class="text-xs opacity-60">
							Keep this page open, and the invite open on the other device.
						</p>
					{:else if session.status === 'waiting'}
						<p class="text-sm">
							<span class="loading loading-dots loading-sm"></span> Waiting for "{
								session.inviterName
							}" to approve this device.
						</p>
						<p class="flex items-baseline text-xs opacity-70">
							<span>They will see&nbsp;</span>
							<DeviceLabel name={presence.myName} fingerprint={myFingerprint} />
						</p>
					{:else if session.status === 'approved'}
						<p class="text-success text-sm">
							Paired with "{session.inviterName}". This device is now in sync group
							<span class="font-mono">{presence.groupId}</span>.
						</p>
						{#if session.receipt}
							{#if session.receipt.received.length > 0}
								<p class="text-sm">
									Received:
									{session.receipt.received
										.map((label) => CREDENTIAL_NAMES[label] ?? label)
										.join(', ')}.
								</p>
							{/if}
							{#if session.receipt.securityKeyKept}
								<p class="text-warning text-sm">
									This device has another security key, which was kept. To use the one of "{
										session.inviterName
									}", change it in Settings.
								</p>
							{/if}
						{/if}
						{#if canLoad}
							<JoinedSources inviterId={session.inviterId} inviterName={session.inviterName} />
							<a href="/" class="btn btn-ghost btn-sm">Not now</a>
						{/if}
					{:else if session.status === 'rejected'}
						<p class="text-sm">"{session.inviterName}" did not approve this device.</p>
						{@render leave()}
					{:else if session.status === 'expired'}
						<p class="text-sm">The invite expired before it was approved. Ask for a new one.</p>
						{@render leave()}
					{:else if session.status === 'error'}
						<p class="text-error text-sm">{session.error || 'Pairing failed.'}</p>
						{@render leave()}
					{/if}
				</div>
			</div>
		{/if}
	</section>
</main>
