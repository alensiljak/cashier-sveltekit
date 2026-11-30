/*
    Pairing by invite link: the inviter/joiner protocol over an in-memory stand-in for trystero.
*/
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Room } from '@trystero-p2p/core';
import { TrustedPeer } from '#lib/data/model';
import {
	deviceIdFromPublicKey,
	formatFingerprint,
	generateDeviceKey,
	type DeviceKey
} from '#lib/sync/deviceKey';
import { parseInvite } from '#lib/sync/invite';
import { InviteSession, JoinSession, type PairingHost } from '#lib/sync/pairing.svelte';
import { buildHello, type HelloMessage, type RelayStrategy } from '#lib/sync/peerPresence.svelte';
import type { FileFingerprint } from '#lib/sync/SyncSource';
import { generateGroupSecret } from '#lib/sync/syncGroup';
import type { JoinChoice } from '#lib/services/joinData';

// ─── an in-memory network ────────────────────────────────────────────────────────────────────

type Handler = ((data: any, ctx: { peerId: string }) => void | Promise<void>) | null;

/** A room that connects every pair of rooms with the same name and password, like the relay would. */
class FakeNet {
	/** Everything that was sent, by the name of the action. */
	sent: { name: string; data: unknown }[] = [];
	private rooms: FakeRoom[] = [];
	private count = 0;

	join(roomId: string, password: string): FakeRoom {
		const room = new FakeRoom(
			this,
			`peer${++this.count}`,
			roomId,
			password,
			`0${this.count}:AA:BB`
		);
		for (const other of this.rooms) {
			if (other.roomId === roomId && other.password === password && !other.left) {
				setTimeout(() => {
					if (room.left || other.left) return;
					room.connect(other);
					other.connect(room);
				}, 0);
			}
		}
		this.rooms.push(room);
		return room;
	}

	deliver(from: FakeRoom, to: string, name: string, data: unknown) {
		this.sent.push({ name, data: structuredClone(data) });
		const target = this.rooms.find((r) => r.selfId === to && !r.left);
		setTimeout(
			() =>
				void target?.actions.get(name)?.handler?.(structuredClone(data), { peerId: from.selfId }),
			0
		);
	}
}

class FakeRoom {
	actions = new Map<
		string,
		{
			handler: Handler;
			onMessage: (h: Handler) => void;
			send: (d: unknown, o?: { target?: string }) => Promise<void>;
		}
	>();
	peers: Record<string, FakeRoom> = {};
	private joinHandlers: ((p: { peerId: string }) => void)[] = [];
	private leaveHandlers: ((p: { peerId: string }) => void)[] = [];
	left = false;

	// Like trystero: handlers are subscribed by calling these, and receive `{ peerId }`.
	onPeerJoin(handler: (p: { peerId: string }) => void) {
		this.joinHandlers.push(handler);
	}
	onPeerLeave(handler: (p: { peerId: string }) => void) {
		this.leaveHandlers.push(handler);
	}
	emitLeave(id: string) {
		for (const h of this.leaveHandlers) h({ peerId: id });
	}

	constructor(
		private net: FakeNet,
		readonly selfId: string,
		readonly roomId: string,
		readonly password: string,
		readonly fingerprint: string
	) {}

	connect(other: FakeRoom) {
		this.peers[other.selfId] = other;
		for (const h of this.joinHandlers) h({ peerId: other.selfId });
	}

	makeAction(name: string) {
		const action = {
			handler: null as Handler,
			onMessage: (h: Handler) => {
				action.handler = h;
			},
			send: async (data: unknown, opts?: { target?: string }) => {
				if (this.left) throw new Error('left the room');
				for (const id of opts?.target ? [opts.target] : Object.keys(this.peers)) {
					this.net.deliver(this, id, name, data);
				}
			}
		};
		this.actions.set(name, action);
		return action;
	}

	/** Enough of trystero's peer info (with an RTCPeerConnection) for `connectionFingerprints`. */
	getPeers() {
		return Object.fromEntries(
			Object.entries(this.peers).map(([id, other]) => [
				id,
				{
					connection: {
						localDescription: { sdp: `a=fingerprint:sha-256 ${this.fingerprint}` },
						remoteDescription: { sdp: `a=fingerprint:sha-256 ${other.fingerprint}` }
					}
				}
			])
		);
	}

	async leave() {
		this.left = true;
		for (const other of Object.values(this.peers)) other.emitLeave(this.selfId);
	}
}

// ─── a device ────────────────────────────────────────────────────────────────────────────────

interface TestHost extends PairingHost {
	trustedPeers: TrustedPeer[];
	secret: string | null;
	key: DeviceKey;
	files: FileFingerprint[];
	members: string[];
	fileSyncSeeds: { peerId: string; remote: FileFingerprint[] }[];
	collections: { joinerId: string; choice: JoinChoice }[];
	received: { data: unknown; inviterId: string }[];
}

const CHOICE: JoinChoice = { connections: ['s3'], securityKey: 'the security key' };

async function device(net: FakeNet, name: string, id = `${name}-uuid`): Promise<TestHost> {
	const key = await generateDeviceKey();
	const host: TestHost = {
		myId: id,
		myName: name,
		strategy: 'nostr' as RelayStrategy,
		trustedPeers: [],
		secret: null,
		key,
		files: [],
		fileSyncSeeds: [],
		getKey: async () => key,
		ensureGroupSecret: async () => (host.secret ??= generateGroupSecret()),
		adoptGroupSecret: async (secret) => {
			host.secret = secret;
		},
		markGroupMember: async (peerId) => {
			host.members.push(peerId);
		},
		useStrategy: async (strategy) => {
			(host as { strategy: RelayStrategy }).strategy = strategy;
		},
		collections: [],
		received: [],
		collectJoinData: async (joinerId, choice) => {
			host.collections.push({ joinerId, choice });
			return {
				version: 3,
				peers: { peers: [], revocations: [] },
				credentials: Object.fromEntries(choice.connections.map((c) => [c, `${name} ${c}`]))
			};
		},
		applyJoinData: async (data, inviterId) => {
			host.received.push({ data, inviterId });
			return { received: ['securityKey'], securityKeyKept: false };
		},
		members: [],
		listFileFingerprints: async () => host.files,
		initializeFileSync: async (peerId, remote) => {
			host.fileSyncSeeds.push({ peerId, remote });
		},
		joinPairingRoom: async ({ roomId, password }) => net.join(roomId, password) as unknown as Room,
		trustVerified: async (peer) => {
			const existing = host.trustedPeers.find((p) => p.id === peer.id);
			if (existing?.publicKey && existing.publicKey !== peer.publicKey) {
				throw new Error('different key');
			}
			host.trustedPeers = host.trustedPeers.filter((p) => p.id !== peer.id);
			const tp = new TrustedPeer();
			Object.assign(tp, { id: peer.id, name: peer.name, publicKey: peer.publicKey });
			host.trustedPeers.push(tp);
			return tp;
		}
	};
	return host;
}

async function until(check: () => boolean, what: string) {
	for (let i = 0; i < 400; i++) {
		if (check()) return;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error('Timed out waiting for ' + what);
}

/** Inviter A has opened an invite; joiner B has opened its link and is in the room. */
async function setup(
	opts: {
		alter?: (link: string) => string;
		inviterFiles?: FileFingerprint[];
		joinerFiles?: FileFingerprint[];
	} = {}
) {
	const net = new FakeNet();
	const a = await device(net, 'Laptop');
	const b = await device(net, 'Anna phone');
	a.files = opts.inviterFiles ?? [];
	b.files = opts.joinerFiles ?? [];
	const invite = new InviteSession(a, { ackTimeoutMs: 100 });
	await invite.start('https://cashier.test');
	const parsed = parseInvite(opts.alter ? opts.alter(invite.link) : invite.link);
	if (!parsed.ok) throw new Error('bad link');
	const join = new JoinSession(b, parsed.payload);
	await join.start();
	return { net, a, b, invite, join };
}

afterEach(() => {
	vi.useRealTimers();
});

describe('pairing by invite', () => {
	it('pairs two devices: approval trusts both ways and hands over the group secret', async () => {
		const { a, b, invite, join } = await setup();

		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		const [candidate] = invite.candidates;
		expect(candidate.name).toBe('Anna phone');
		expect(candidate.fingerprint).toBe(
			formatFingerprint(await deviceIdFromPublicKey(b.key.publicKey))
		);
		expect(join.status).not.toBe('approved');
		expect(b.trustedPeers).toHaveLength(0);

		await invite.approve(candidate.trysteroId, CHOICE);
		await until(() => join.status === 'approved', 'the joiner to be approved');

		expect(invite.status).toBe('approved');
		expect(a.trustedPeers.map((p) => [p.id, p.publicKey])).toEqual([
			['Anna phone-uuid', b.key.publicKey]
		]);
		expect(b.trustedPeers.map((p) => [p.id, p.publicKey])).toEqual([
			['Laptop-uuid', a.key.publicKey]
		]);
		expect(a.secret).toBeTruthy();
		expect(b.secret).toBe(a.secret);
		expect(a.members).toEqual([b.myId]);
		expect(b.members).toEqual([a.myId]);
	});

	it('moves the joiner to the discovery network named in the invite', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const b = await device(net, 'Anna phone');
		(a as { strategy: RelayStrategy }).strategy = 'mqtt';
		const invite = new InviteSession(a, { ackTimeoutMs: 100 });
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');
		const join = new JoinSession(b, parsed.payload);
		await join.start();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		expect(b.strategy).toBe('nostr');

		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await until(() => join.status === 'approved', 'the joiner to be approved');

		expect(b.strategy).toBe('mqtt');
	});

	it('exchanges file hashes so both devices can seed the starting sync baseline', async () => {
		const inviterFiles = [{ path: 'laptop.beancount', hash: 'hash-laptop' }];
		const joinerFiles = [{ path: 'phone.beancount', hash: 'hash-phone' }];
		const { a, b, invite, join } = await setup({ inviterFiles, joinerFiles });

		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await until(() => join.status === 'approved', 'the joiner to be approved');
		await until(
			() => a.fileSyncSeeds.length === 1 && b.fileSyncSeeds.length === 1,
			'both devices to seed their baseline'
		);

		expect(b.fileSyncSeeds).toEqual([{ peerId: a.myId, remote: inviterFiles }]);
		expect(a.fileSyncSeeds).toEqual([{ peerId: b.myId, remote: joinerFiles }]);
	});

	it('does not trust the joiner before the inviter approves', async () => {
		const { a, b, invite, join } = await setup();

		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		await until(() => join.status === 'waiting', 'the joiner to see the inviter');

		expect(a.trustedPeers).toHaveLength(0);
		expect(b.trustedPeers).toHaveLength(0);
		expect(b.secret).toBeNull();
	});

	it('lets the inviter turn a device away, and the invite stays open', async () => {
		const { a, b, invite, join } = await setup();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		// The joiner must have verified the inviter's hello first: a reject that arrives while
		// it is still 'connecting' is not applied, so wait until it waits on the inviter.
		await until(() => join.status === 'waiting', 'the joiner to see the inviter');

		await invite.reject(invite.candidates[0].trysteroId);
		await until(() => join.status === 'rejected', 'the joiner to be rejected');

		expect(invite.status).toBe('waiting');
		expect(invite.candidates).toHaveLength(0);
		expect(a.trustedPeers).toHaveLength(0);
		expect(b.trustedPeers).toHaveLength(0);
		expect(b.secret).toBeNull();
	});

	it('works once: a second device cannot be approved after the first', async () => {
		const { net, invite } = await setup();
		const c = await device(net, 'Intruder');
		const link = parseInvite(invite.link);
		if (!link.ok) throw new Error('bad link');
		const second = new JoinSession(c, link.payload);
		await second.start();
		await until(() => invite.candidates.length === 2, 'both joiners to show up');

		const [first, other] = invite.candidates;
		await invite.approve(first.trysteroId, CHOICE);

		await expect(invite.approve(other.trysteroId, CHOICE)).rejects.toThrow('no longer open');
		expect(c.trustedPeers).toHaveLength(0);
		expect(c.secret).toBeNull();
	});

	it('does not list a device that sends no proof of its key (an older version)', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const invite = new InviteSession(a);
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');

		// A raw peer in the invite room that sends the old, unsigned hello.
		const { deriveInviteRoom, deriveInvitePassword } = await import('#lib/sync/invite');
		const room = net.join(
			await deriveInviteRoom(parsed.payload.seed),
			await deriveInvitePassword(parsed.payload.seed)
		);
		const hello = room.makeAction('hello');
		room.onPeerJoin(
			({ peerId }) =>
				void hello.send({ id: 'old-uuid', name: 'Old phone' } satisfies HelloMessage, {
					target: peerId
				})
		);
		await new Promise((r) => setTimeout(r, 50));

		expect(invite.candidates).toHaveLength(0);
		await invite.close();
	});

	it('does not list a hello replayed from another connection', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const b = await device(net, 'Anna phone');
		const invite = new InviteSession(a);
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');

		const { deriveInviteRoom, deriveInvitePassword } = await import('#lib/sync/invite');
		const room = net.join(
			await deriveInviteRoom(parsed.payload.seed),
			await deriveInvitePassword(parsed.payload.seed)
		);
		const hello = room.makeAction('hello');
		// B's hello, signed for some other connection.
		const stale = await buildHello({ id: b.myId, name: b.myName }, b.key, {
			local: 'EE:EE:EE',
			remote: 'FF:FF:FF'
		});
		room.onPeerJoin(({ peerId }) => void hello.send(stale, { target: peerId }));
		await new Promise((r) => setTimeout(r, 50));

		expect(invite.candidates).toHaveLength(0);
		await invite.close();
	});

	it('is ignored by a joiner whose link names another device', async () => {
		const { a, b, invite, join } = await setup({
			alter: (link) => {
				// Swap the fingerprint for a different device's.
				const token = link.slice(link.indexOf('#') + 1);
				const json = JSON.parse(atob(token.replace(/-/g, '+').replace(/_/g, '/')));
				json.fingerprint = 'abcdefghjkmnpqrstvwxyz0123'.slice(0, 26);
				return (
					'#' +
					btoa(JSON.stringify(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
				);
			}
		});

		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await new Promise((r) => setTimeout(r, 50));

		// The inviter is not the device the link names: the joiner trusts nothing and takes no secret.
		expect(join.status).toBe('connecting');
		expect(b.trustedPeers).toHaveLength(0);
		expect(b.secret).toBeNull();
		expect(a.trustedPeers).toHaveLength(1);
		await join.close();
	});

	it('cannot approve a device whose key differs from the trusted one with that ID', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const real = await generateDeviceKey();
		const known = new TrustedPeer();
		Object.assign(known, { id: 'Anna phone-uuid', name: 'Anna phone', publicKey: real.publicKey });
		a.trustedPeers = [known];
		const b = await device(net, 'Anna phone');
		const invite = new InviteSession(a);
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');
		await new JoinSession(b, parsed.payload).start();

		await until(() => invite.candidates.length === 1, 'the joiner to show up');

		expect(invite.candidates[0].issue).toBe('key-mismatch');
		await expect(invite.approve(invite.candidates[0].trysteroId, CHOICE)).rejects.toThrow(
			'different key'
		);
		expect(a.trustedPeers).toEqual([known]);
		await invite.close();
	});

	it('trusts nothing and takes no secret when the inviter sends an invalid one', async () => {
		const { a, b, invite, join } = await setup();
		a.ensureGroupSecret = async () => 'not a secret';
		await until(() => invite.candidates.length === 1, 'the joiner to show up');

		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await until(() => join.status === 'error', 'the joiner to refuse');

		expect(b.trustedPeers).toHaveLength(0);
		expect(b.secret).toBeNull();
	});

	it('refuses to adopt anything when the inviter key conflicts with a trusted record', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const b = await device(net, 'Anna phone');
		const known = new TrustedPeer();
		Object.assign(known, {
			id: 'Laptop-uuid',
			name: 'Laptop',
			publicKey: (await generateDeviceKey()).publicKey
		});
		b.trustedPeers = [known];
		const invite = new InviteSession(a, { ackTimeoutMs: 100 });
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');
		const join = new JoinSession(b, parsed.payload);
		await join.start();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');

		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await until(() => join.status === 'error', 'the joiner to refuse');

		expect(b.secret).toBeNull();
		expect(b.trustedPeers).toEqual([known]);
	});
});

describe('what joining sends', () => {
	it('sends only hellos before approval, and nothing of the secrets in the link', async () => {
		const { net, a, b, invite, join } = await setup();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		await until(() => join.status === 'waiting', 'the joiner to see the inviter');

		expect(new Set(net.sent.map((m) => m.name))).toEqual(new Set(['hello']));
		expect(a.collections).toHaveLength(0);
		expect(b.received).toHaveLength(0);
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');
		expect(Object.keys(parsed.payload).sort()).toEqual(
			['exp', 'fingerprint', 'name', 'seed', 'strategy', 'v'].sort()
		);
		await invite.close();
		await join.close();
	});

	it('hands the joiner what the host collected for the choice', async () => {
		const { a, b, invite, join } = await setup();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');

		await invite.approve(invite.candidates[0].trysteroId, CHOICE);
		await until(() => join.status === 'approved', 'the joiner to be approved');

		expect(a.collections).toEqual([{ joinerId: b.myId, choice: CHOICE }]);
		expect(b.received).toEqual([
			{
				inviterId: a.myId,
				data: expect.objectContaining({ credentials: { s3: 'Laptop s3' } })
			}
		]);
		expect(join.receipt).toEqual({ received: ['securityKey'], securityKeyKept: false });
		expect(join.inviterId).toBe(a.myId);
	});

	it('sends nothing to a device that is turned away', async () => {
		const { net, a, invite, join } = await setup();
		await until(() => invite.candidates.length === 1, 'the joiner to show up');
		await until(() => join.status === 'waiting', 'the joiner to see the inviter');

		await invite.reject(invite.candidates[0].trysteroId);
		await until(() => join.status === 'rejected', 'the joiner to be rejected');

		expect(a.collections).toHaveLength(0);
		expect(net.sent.some((m) => m.name === 'pair-approve')).toBe(false);
	});

	it('sends nothing when what to send cannot be collected, such as with a wrong key', async () => {
		const { net, a, invite, join } = await setup();
		a.collectJoinData = async () => {
			throw new Error('Wrong security key.');
		};
		await until(() => invite.candidates.length === 1, 'the joiner to show up');

		await invite.approve(invite.candidates[0].trysteroId, CHOICE);

		expect(invite.status).toBe('error');
		expect(net.sent.some((m) => m.name === 'pair-approve')).toBe(false);
		await join.close();
	});
});

describe('invite lifetime', () => {
	it('is refused by a joiner once expired, without joining the room', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const b = await device(net, 'Anna phone');
		const invite = new InviteSession(a);
		await invite.start('https://cashier.test');
		const parsed = parseInvite(invite.link);
		if (!parsed.ok) throw new Error('bad link');

		const join = new JoinSession(b, parsed.payload, { now: () => parsed.payload.exp + 1 });
		await join.start();

		expect(join.status).toBe('expired');
		await new Promise((r) => setTimeout(r, 30));
		expect(invite.candidates).toHaveLength(0);
		await invite.close();
	});

	it('expires on the inviter side and leaves the room', async () => {
		vi.useFakeTimers();
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		const invite = new InviteSession(a);
		await invite.start('https://cashier.test');
		expect(invite.status).toBe('waiting');

		await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);

		expect(invite.status).toBe('expired');
	});

	it('creates the group secret on the first invite', async () => {
		const net = new FakeNet();
		const a = await device(net, 'Laptop');
		expect(a.secret).toBeNull();

		await new InviteSession(a).start('https://cashier.test');

		expect(a.secret).toBeTruthy();
	});
});
