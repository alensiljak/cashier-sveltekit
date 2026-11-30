/**
 * Pairing two devices by invite link (doc/projects/2026-11-11_device-identity.md, step 3).
 *
 * Both sides meet in a one-use room derived from the invite (see invite.ts) and exchange the same
 * signed hello as Peer Sync does (see `buildHello` / `assessHello`):
 *
 * - The **joiner** accepts only the hello whose key hashes to the `fingerprint` in the link. Opening
 *   the link is its consent, so it trusts that device once it approves.
 * - The **inviter** lists every verified device that arrives ("Anna's phone · 7KQ2-M9XA wants to
 *   join"). Approving is what authenticates the joiner, who is otherwise unknown to it. Then it
 *   trusts the joiner, sends the sync group secret with what the user chose, the security key and
 *   the trusted devices (services/joinData.ts), and leaves the room, so a link works once. Before
 *   that, only the signed hellos are sent.
 *
 * Nobody is trusted without a verified signature, and a leaked link only lets a stranger ask.
 */
import type { MessageAction, Room } from '@trystero-p2p/core';
import type { TrustedPeer } from '#lib/data/model';
import { deviceIdFromPublicKey, type DeviceKey } from '#lib/sync/deviceKey';
import type { FileFingerprint } from '#lib/sync/SyncSource';
import {
	deriveInvitePassword,
	deriveInviteRoom,
	createInvitePayload,
	inviteLink,
	type InvitePayload
} from '#lib/sync/invite';
import {
	assessHello,
	buildHello,
	connectionFingerprints,
	type HelloMessage,
	type RelayStrategy
} from '#lib/sync/peerPresence.svelte';
import { isValidGroupSecret } from '#lib/sync/syncGroup';
import { noteSecretsEntered } from '#lib/services/signOut';
import type { JoinChoice, JoinData, JoinReceipt } from '#lib/services/joinData';

/** How long the inviter waits for the joiner to confirm it has the secret and send its file hashes before it leaves. */
const ACK_TIMEOUT_MS = 20_000;

/** What a pairing session needs from this device. `PeerPresence` implements it; tests supply their own. */
export interface PairingHost {
	readonly myId: string;
	readonly myName: string;
	readonly strategy: RelayStrategy;
	readonly trustedPeers: TrustedPeer[];
	getKey(): Promise<DeviceKey>;
	ensureGroupSecret(): Promise<string>;
	adoptGroupSecret(secret: string): Promise<void>;
	/** Records that the trusted device is in this device's group. */
	markGroupMember(peerId: string): Promise<void>;
	/** Meets the group on this discovery network from now on. */
	useStrategy(strategy: RelayStrategy): Promise<void>;
	/** What to send to the approved device. Throws when the security key is wrong. */
	collectJoinData(joinerId: string, choice: JoinChoice): Promise<JoinData>;
	/** Saves what the approving device sent. */
	applyJoinData(data: unknown, inviterId: string): Promise<JoinReceipt>;
	joinPairingRoom(opts: {
		strategy: RelayStrategy;
		roomId: string;
		password: string;
	}): Promise<Room>;
	/** IDs of evicted devices; pairing with one on purpose clears its eviction (`readmit`). */
	readonly evicted?: ReadonlySet<string>;
	trustVerified(peer: {
		id: string;
		name: string;
		publicKey: string;
		readmit?: boolean;
	}): Promise<TrustedPeer>;
	/**
	 * The Beancount files this device holds, sent to the other end during pairing so both can record
	 * the starting sync baseline. Omitted by hosts without file sync.
	 */
	listFileFingerprints?(): Promise<FileFingerprint[]>;
	/** Records the paired device's files as this device's starting baseline. Best effort. */
	initializeFileSync?(peerId: string, remote: FileFingerprint[]): Promise<void>;
}

/** `data` is missing in the approval of versions before it was sent. */
type ApproveMsg = { secret: string; files?: FileFingerprint[]; data?: JoinData };
type AckMsg = { v: 1; files?: FileFingerprint[] };
type NoticeMsg = { v: 1 };

interface PairingActions {
	room: Room;
	hello: MessageAction<HelloMessage>;
	approve: MessageAction<ApproveMsg>;
	reject: MessageAction<NoticeMsg>;
	ack: MessageAction<AckMsg>;
}

/** The other end's files, or undefined when it has no file-sync hooks or listing failed. */
async function fileFingerprints(host: PairingHost): Promise<FileFingerprint[] | undefined> {
	if (!host.listFileFingerprints) return undefined;
	try {
		return await host.listFileFingerprints();
	} catch (e) {
		console.warn('Could not list Beancount files for the sync baseline', e);
		return undefined;
	}
}

/** Seeds the starting baseline; a failure must never fail the pairing itself. */
async function seedFileSync(
	host: PairingHost,
	peerId: string,
	remote: FileFingerprint[] | undefined
): Promise<void> {
	if (!remote || !host.initializeFileSync) return;
	try {
		await host.initializeFileSync(peerId, remote);
	} catch (e) {
		console.warn('Could not initialize the Beancount sync baseline', e);
	}
}

/** The room's actions, with this device's signed hello sent to every peer that joins. */
async function openPairingRoom(host: PairingHost, payload: InvitePayload): Promise<PairingActions> {
	const room = await host.joinPairingRoom({
		strategy: payload.strategy,
		roomId: await deriveInviteRoom(payload.seed),
		password: await deriveInvitePassword(payload.seed)
	});
	// Action names are limited to 12 bytes.
	const hello = room.makeAction('hello') as unknown as MessageAction<HelloMessage>;
	const approve = room.makeAction('pair-approve') as unknown as MessageAction<ApproveMsg>;
	const reject = room.makeAction('pair-reject') as unknown as MessageAction<NoticeMsg>;
	const ack = room.makeAction('pair-ack') as unknown as MessageAction<AckMsg>;

	room.onPeerJoin(({ peerId }) => {
		void (async () => {
			try {
				const msg = await buildHello(
					{ id: host.myId, name: host.myName },
					await host.getKey(),
					connectionFingerprints(room.getPeers()[peerId])
				);
				await hello.send(msg, { target: peerId });
			} catch (e) {
				console.error('Could not send hello', e);
			}
		})();
	});
	return { room, hello, approve, reject, ack };
}

/** A verified device waiting in the invite room for the inviter's decision. */
export interface Candidate {
	trysteroId: string;
	/** Its device ID as it announces it. */
	id: string;
	/** The name it announces; anyone can announce any name. */
	name: string;
	/** Short fingerprint of its key (`7KQ2-M9XA`). */
	fingerprint: string;
	publicKey: string;
	/** This device is already trusted with this key (it is joining again, e.g. after clearing the sync group). */
	alreadyTrusted: boolean;
	/** The key differs from the one trusted under the same ID: it cannot be approved. */
	issue?: 'key-mismatch';
	/** This device was evicted from the group. Approving it pairs with it again, which clears that here. */
	evicted: boolean;
}

export type InviteStatus =
	| 'idle'
	| 'starting'
	| 'waiting'
	| 'approved'
	| 'expired'
	| 'closed'
	| 'error';

export class InviteSession {
	status = $state<InviteStatus>('idle');
	link = $state('');
	/** Expiry of the link, ms since the epoch. */
	expiresAt = $state(0);
	candidates = $state<Candidate[]>([]);
	error = $state('');
	/** Name of the device that was approved. */
	approvedName = $state('');

	private room: Room | null = null;
	private actions: PairingActions | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private ackWaiter: {
		peerId: string;
		resolve: (files: FileFingerprint[] | undefined) => void;
	} | null = null;

	private now: () => number;
	private ackTimeoutMs: number;

	constructor(
		private host: PairingHost,
		options: { now?: () => number; ackTimeoutMs?: number } = {}
	) {
		this.now = options.now ?? Date.now;
		this.ackTimeoutMs = options.ackTimeoutMs ?? ACK_TIMEOUT_MS;
	}

	/** Creates the invite and waits in its room. `origin` is the app's own origin for the link. */
	async start(origin: string): Promise<void> {
		if (this.status !== 'idle') return;
		this.status = 'starting';
		try {
			// The group exists from the first invite on, so there is a secret to hand over.
			await this.host.ensureGroupSecret();
			const key = await this.host.getKey();
			const payload = createInvitePayload(
				{
					name: this.host.myName,
					fingerprint: await deviceIdFromPublicKey(key.publicKey),
					strategy: this.host.strategy
				},
				this.now()
			);
			this.link = inviteLink(origin, payload);
			this.expiresAt = payload.exp;

			const actions = await openPairingRoom(this.host, payload);
			this.actions = actions;
			this.room = actions.room;
			actions.hello.onMessage((data, { peerId }) => this.onHello(data, peerId));
			actions.ack.onMessage((data, { peerId }) => {
				if (this.ackWaiter?.peerId === peerId) this.ackWaiter.resolve(data?.files);
			});
			actions.room.onPeerLeave(({ peerId }) => {
				this.candidates = this.candidates.filter((c) => c.trysteroId !== peerId);
			});

			this.timer = setTimeout(() => void this.expire(), Math.max(0, payload.exp - this.now()));
			this.status = 'waiting';
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			this.status = 'error';
			await this.leaveRoom();
		}
	}

	private async onHello(data: HelloMessage, peerId: string): Promise<void> {
		if (this.status !== 'waiting') return;
		const assessed = await assessHello(
			data,
			connectionFingerprints(this.room?.getPeers()[peerId]),
			this.host.trustedPeers,
			this.host.evicted
		);
		// A device that can't prove a key (older version, forged hello) can't be paired at all.
		if (!assessed.verified || !assessed.publicKey) return;
		const candidate: Candidate = {
			trysteroId: peerId,
			id: data.id,
			name: data.name,
			fingerprint: assessed.fingerprint ?? '',
			publicKey: assessed.publicKey,
			alreadyTrusted: assessed.isTrusted,
			issue: assessed.trustIssue === 'key-mismatch' ? 'key-mismatch' : undefined,
			evicted: !!assessed.evicted
		};
		this.candidates = [...this.candidates.filter((c) => c.trysteroId !== peerId), candidate];
	}

	/** Trusts the device, hands it the group secret and what was chosen, and closes the invite. */
	async approve(trysteroId: string, choice: JoinChoice): Promise<void> {
		const candidate = this.candidates.find((c) => c.trysteroId === trysteroId);
		if (this.status !== 'waiting' || !candidate || !this.actions) {
			throw new Error('This invite is no longer open');
		}
		if (candidate.issue) {
			throw new Error(
				'This device presents a different key than the trusted device with the same ID.'
			);
		}
		// One approval per link: from here on nobody else can be approved.
		this.status = 'approved';
		this.approvedName = candidate.name;
		this.candidates = [];
		try {
			await this.host.trustVerified({
				id: candidate.id,
				name: candidate.name,
				publicKey: candidate.publicKey,
				readmit: true
			});
			// Hashed only now: a candidate that is rejected or never approved costs nothing.
			const files = await fileFingerprints(this.host);
			const secret = await this.host.ensureGroupSecret();
			// After the trust: that ends an earlier removal of this device, which is then not sent.
			const data = await this.host.collectJoinData(candidate.id, choice);
			const acked = Promise.withResolvers<FileFingerprint[] | undefined>();
			this.ackWaiter = { peerId: trysteroId, resolve: acked.resolve };
			await this.actions.approve.send({ secret, files, data }, { target: trysteroId });
			await this.host.markGroupMember(candidate.id);
			const timeout = Promise.withResolvers<undefined>();
			const giveUp = setTimeout(() => timeout.resolve(undefined), this.ackTimeoutMs);
			const ackedFiles = await Promise.race([acked.promise, timeout.promise]);
			clearTimeout(giveUp);
			await seedFileSync(this.host, candidate.id, ackedFiles);
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			this.status = 'error';
		} finally {
			await this.leaveRoom();
		}
	}

	/** Turns a device away. It is told, and the invite stays open for others. */
	async reject(trysteroId: string): Promise<void> {
		this.candidates = this.candidates.filter((c) => c.trysteroId !== trysteroId);
		try {
			await this.actions?.reject.send({ v: 1 }, { target: trysteroId });
		} catch {
			// The device may have left already.
		}
	}

	/** Cancels the invite. An approval that already happened stays. */
	async close(): Promise<void> {
		if (this.status === 'waiting' || this.status === 'starting' || this.status === 'idle') {
			this.status = 'closed';
		}
		await this.leaveRoom();
	}

	private async expire(): Promise<void> {
		if (this.status === 'waiting') this.status = 'expired';
		this.candidates = [];
		await this.leaveRoom();
	}

	private async leaveRoom(): Promise<void> {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		this.ackWaiter?.resolve(undefined);
		this.ackWaiter = null;
		const room = this.room;
		this.room = null;
		this.actions = null;
		await room?.leave();
	}
}

export type JoinStatus =
	| 'idle'
	| 'connecting'
	| 'waiting'
	| 'approved'
	| 'rejected'
	| 'expired'
	| 'error';

export class JoinSession {
	status = $state<JoinStatus>('idle');
	error = $state('');
	/** The inviter's name: as the link says until its hello is verified, then as it announces it. */
	inviterName = $state('');
	/** The inviter's device ID, once its hello is verified. */
	inviterId = $state('');
	/** What the inviter sent besides the sync group, once approved. */
	receipt = $state.raw<JoinReceipt | null>(null);

	private room: Room | null = null;
	private actions: PairingActions | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private inviter: { trysteroId: string; id: string; name: string; publicKey: string } | null =
		null;
	/** An approval can arrive before the inviter's hello has been checked. */
	private earlyApproval: { peerId: string; message: ApproveMsg } | null = null;
	private finishing = false;

	private now: () => number;

	constructor(
		private host: PairingHost,
		readonly invite: InvitePayload,
		options: { now?: () => number } = {}
	) {
		this.now = options.now ?? Date.now;
		this.inviterName = invite.name;
	}

	/** Joins the invite's room and waits for the inviter's decision. */
	async start(): Promise<void> {
		if (this.status !== 'idle') return;
		if (this.invite.exp <= this.now()) {
			this.status = 'expired';
			return;
		}
		this.status = 'connecting';
		try {
			const actions = await openPairingRoom(this.host, this.invite);
			this.actions = actions;
			this.room = actions.room;
			actions.hello.onMessage((data, { peerId }) => this.onHello(data, peerId));
			actions.approve.onMessage((data, { peerId }) => this.onApprove(data, peerId));
			actions.reject.onMessage((_data, { peerId }) => {
				if (this.inviter?.trysteroId === peerId && this.status === 'waiting') {
					this.status = 'rejected';
					void this.leaveRoom();
				}
			});
			this.timer = setTimeout(
				() => {
					if (this.status === 'connecting' || this.status === 'waiting') this.status = 'expired';
					void this.leaveRoom();
				},
				Math.max(0, this.invite.exp - this.now())
			);
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			this.status = 'error';
			await this.leaveRoom();
		}
	}

	private async onHello(data: HelloMessage, peerId: string): Promise<void> {
		if (this.inviter || (this.status !== 'connecting' && this.status !== 'waiting')) return;
		const assessed = await assessHello(
			data,
			connectionFingerprints(this.room?.getPeers()[peerId]),
			this.host.trustedPeers,
			this.host.evicted
		);
		if (!assessed.verified || !assessed.publicKey) return;
		// Other joiners share this room. Only the device the link names is the inviter.
		if ((await deviceIdFromPublicKey(assessed.publicKey)) !== this.invite.fingerprint) return;
		if (this.inviter) return;

		this.inviter = {
			trysteroId: peerId,
			id: data.id,
			name: data.name,
			publicKey: assessed.publicKey
		};
		this.inviterName = data.name;
		this.inviterId = data.id;
		this.status = 'waiting';
		const early = this.earlyApproval;
		if (early && early.peerId === peerId) await this.finish(early.message);
	}

	private async onApprove(data: ApproveMsg, peerId: string): Promise<void> {
		if (this.status !== 'connecting' && this.status !== 'waiting') return;
		if (!this.inviter) {
			this.earlyApproval = { peerId, message: data };
			return;
		}
		if (peerId !== this.inviter.trysteroId) return;
		await this.finish(data);
	}

	/** The inviter approved: trust it, take over what it sent and confirm. */
	private async finish(message: ApproveMsg | undefined): Promise<void> {
		const { secret, files: remoteFiles, data } = message ?? ({} as Partial<ApproveMsg>);
		const inviter = this.inviter;
		if (!inviter || this.finishing) return;
		this.finishing = true;
		try {
			if (!isValidGroupSecret(secret))
				throw new Error('The invite did not carry a valid sync group.');
			await this.host.trustVerified({
				id: inviter.id,
				name: inviter.name,
				publicKey: inviter.publicKey,
				readmit: true
			});
			await this.host.adoptGroupSecret(secret);
			await noteSecretsEntered();
			// The group meets on the inviter's network: on any other, the two would never see each other.
			await this.host.useStrategy(this.invite.strategy);
			await this.host.markGroupMember(inviter.id);
			if (data) this.receipt = await this.host.applyJoinData(data, inviter.id);
			const files = await fileFingerprints(this.host);
			this.status = 'approved';
			await this.actions?.ack.send({ v: 1, files }, { target: inviter.trysteroId });
			await seedFileSync(this.host, inviter.id, remoteFiles);
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			this.status = 'error';
		} finally {
			await this.leaveRoom();
		}
	}

	async close(): Promise<void> {
		if (this.status === 'connecting' || this.status === 'waiting' || this.status === 'idle') {
			this.status = 'idle';
		}
		await this.leaveRoom();
	}

	private async leaveRoom(): Promise<void> {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		const room = this.room;
		this.room = null;
		this.actions = null;
		await room?.leave();
	}
}
