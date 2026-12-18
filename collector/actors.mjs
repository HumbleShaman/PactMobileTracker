// Who sends Pact's swaps.
//
// The pact.fi swaps feed names a `sender` per swap. For a swap made inside a
// contract call (swap id has an inner path, e.g. "67127933:36:7") that is the
// calling app's account, so routers and bot contracts show up under one
// address each. For a top-level swap it is the wallet that signed it.
//
// Senders are grouped (a known actor; contracts from one creator; one bot
// wallet), and the busiest groups by 7-day volume become the dashboard's named
// "lines", each with a colour slot it keeps while it stays busy (see roster()).
// Everything else lands on "Other bots" (contracts, and wallets trading like
// bots) or "Wallets". Unknown contracts are resolved to their app id and
// creator once, via the indexer.

import { appAddress } from './rewards.mjs';

/** Named lines the dashboard can colour at once (slots s0–s5), plus the two catch-alls. */
export const SLOTS = 6;
export const FIXED = [
	{ key: 'bots', name: 'Other bots', kind: 'bot', code: 'B', note: 'Other contracts, and wallets that trade like bots' },
	{ key: 'wallets', name: 'Wallets', kind: 'wallet', code: 'W', note: 'People and small scripts trading directly' }
];
/** Actors we can name. `slot` is the colour each keeps whenever it is a named line. */
export const KNOWN_LINES = {
	hay: { name: 'Hay router', kind: 'router', code: 'H', slot: 0, note: 'TxnLab Haystack aggregator; quotes Pact against every DEX' },
	nkbd: { name: 'NKBD arb', kind: 'arb', code: 'N', slot: 1, note: 'Atomic Tinyman↔Pact arbitrage contracts' },
	q6ww: { name: 'Q6WW arb', kind: 'arb', code: 'Q', slot: 2, note: "Algorand's largest arbitrage wallet; trades every DEX" },
	rcfx: { name: 'RCFX bot', kind: 'arb', code: 'R', slot: 3, note: 'Multi-DEX bot contracts from one creator (RCFXKJ7J…)' },
	deflex: { name: 'Deflex', kind: 'router', code: 'D', slot: 4, note: 'Deflex aggregator (Pera swap, Hay web)' },
	vestige: { name: 'Vestige', kind: 'router', code: 'V', slot: 5, note: 'Vestige aggregator' },
	d5vq: { name: 'D5VQ arb', kind: 'arb', code: '5', note: 'Wallet that prices off exchanges and settles on DEXes' }
};
const ROUTERS = new Set(['hay', 'deflex', 'vestige']);

/** A wallet with at least this many swaps in 7 days is treated as a bot. */
export const BOT_SWAPS_7D = 200;
/** A group becomes a named line at this share of 7-day volume, and keeps its slot down to KEEP_SHARE. */
const NAME_SHARE = 0.015;
const KEEP_SHARE = 0.0075;

const app = (id) => appAddress(id);

/** address → { name, line } for known actors (line = a KNOWN_LINES key). */
export const KNOWN = {
	[app(3757715482)]: { name: 'Hay router', line: 'hay', app: 3757715482 },
	[app(3279848327)]: { name: 'Hay router (old)', line: 'hay', app: 3279848327 },
	NKBDACORTZ7LGES4UUHLGQ6UE3WFG7YSMMP76YDWOFCAR5SPOEW447TBYU: { name: 'NKBD arb', line: 'nkbd', app: 3251784052 },
	[app(3251784052)]: { name: 'NKBD arb (app)', line: 'nkbd', app: 3251784052 },
	Q6WW3COZ5CIBLXF3F6ULOW3DTV3APR32FTSGGIXCSFIJRSDNFSU2P6PBP4: { name: 'Q6WW', line: 'q6ww' },
	[app(3770175877)]: { name: 'RCFX bot A', line: 'rcfx', app: 3770175877 },
	[app(3769757823)]: { name: 'RCFX bot B', line: 'rcfx', app: 3769757823 },
	[app(3172554435)]: { name: 'Deflex', line: 'deflex', app: 3172554435 },
	[app(1222048105)]: { name: 'Vestige', line: 'vestige', app: 1222048105 },
	D5VQREMTQNXUXCVEEKTB5AIRVSV7AH5Y6B2D7JNN2YDCNJGNXQCZ2FCL7I: { name: 'D5VQ', line: 'd5vq' },
	PACTFIXB37PE7MGBKBCTXPDBSIQRAUMODTFS4RDZQS473PGETKYR6ETBCQ: { name: 'PACTFIXB…', line: 'wallets' }
};
/** Contracts from these creators join the creator's known line (new bot versions keep their name). */
const KNOWN_CREATORS = {
	RCFXKJ7J7PJLYMSIG2MUN5PPGJUNCOOHCHK6TBZ2NCP5MSVMYVM4M5RRCI: 'rcfx',
	NKBDACORTZ7LGES4UUHLGQ6UE3WFG7YSMMP76YDWOFCAR5SPOEW447TBYU: 'nkbd'
};
/** Creators worth naming in a contract's label. */
const CREATOR_NAMES = { PACTFIIFTBWHD52WFMKTSCDZWFVWZK4ZDSWIZHMROZLYD5PZFA4TLCWP7I: 'Pact deployer' };

/** Top-level apps that identify a router when a swap's caller is an unknown contract. */
const ROUTER_APPS = { 3757715482: 'hay', 3279848327: 'hay', 3172554435: 'deflex', 1222048105: 'vestige', 3251784052: 'nkbd' };

/** Is this swap made inside a contract call? */
export const isInner = (swapId) => (swapId.split(':')[2] ?? '') !== '';

/** Is this sender a router (an aggregator's app account), whose users are found from the txn? */
export function isRouter(addr, meta) {
	const k = KNOWN[addr];
	if (k) return ROUTERS.has(k.line);
	return !!(meta?.app && ROUTERS.has(ROUTER_APPS[meta.app]));
}

const shortOf = (a) => a.slice(0, 8) + '…';
const gk = (prefix, a) => prefix + a.slice(0, 7).toLowerCase();

/**
 * Display name and group for a sender (the group may or may not be a named line; see roster()).
 * meta: state.mk.actors[addr] ({ inner, app, creator, via }), swaps7d: swap count over 7 days.
 */
export function classify(addr, meta, swaps7d = 0) {
	const k = KNOWN[addr];
	if (k) return { name: k.name, group: k.line, app: k.app ?? null };
	const short = shortOf(addr);
	if (meta?.app && ROUTER_APPS[meta.app]) return { name: short, group: ROUTER_APPS[meta.app], app: meta.app };
	// A contract a known actor calls (e.g. Q6WW through a Pact-deployed app) rides that actor's line.
	const via = meta?.via && KNOWN[meta.via];
	if (via) return { name: (meta.app ? 'App ' + meta.app : short) + ' via ' + via.name, group: via.line, app: meta.app ?? null };
	if (meta?.inner) {
		const name = meta.app ? 'App ' + meta.app : short;
		if (meta.creator && KNOWN_CREATORS[meta.creator]) return { name, group: KNOWN_CREATORS[meta.creator], app: meta.app ?? null };
		if (meta.creator) return { name, group: gk('c', meta.creator), app: meta.app ?? null, creator: meta.creator };
		return { name, group: gk('a', addr), app: meta.app ?? null };
	}
	return { name: short, group: swaps7d >= BOT_SWAPS_7D ? gk('w', addr) : 'wallets', app: null };
}

/**
 * Pick the named lines: the busiest groups by 7-day volume, each keeping its colour slot while it stays
 * busy, so a colour always means the same trader. `slots` (state.mk.roster.slots) is updated in place.
 * groups: Map(group → { vol, members: Set(addr), apps: Set, creator, wallet }); total: 7-day volume.
 * nfd: address → NFD name. Returns { lines, lineOf(group) }.
 */
export function roster(slots, groups, total, nfd = {}) {
	const ranked = [...groups.entries()].filter(([g]) => g !== 'wallets').sort((x, y) => y[1].vol - x[1].vol);
	const rank = new Map(ranked.map(([g], i) => [g, i]));
	const share = (g) => (total > 0 ? (groups.get(g)?.vol ?? 0) / total : 0);
	// Keep a slot while the group stays in the top 9 and above KEEP_SHARE.
	for (let i = 0; i < SLOTS; i++) if (slots[i] && !(rank.get(slots[i]) < 9 && share(slots[i]) >= KEEP_SHARE)) slots[i] = null;
	// Newcomers, busiest first. Known actors take their usual colour when it's free; others take the
	// slots whose usual owner is least likely back (Vestige's, Deflex's, …), so Hay stays blue and Q6WW green.
	const free = () => slots.map((g, i) => (g ? -1 : i)).filter((i) => i >= 0);
	const join = ranked.filter(([g]) => !slots.includes(g) && share(g) >= NAME_SHARE).slice(0, free().length).map(([g]) => g);
	for (const g of join) {
		const pref = KNOWN_LINES[g]?.slot;
		if (pref != null && slots[pref] == null) slots[pref] = g;
	}
	const ORDER = [5, 4, 3, 1, 2, 0];
	for (const g of join) {
		if (slots.includes(g)) continue;
		const i = ORDER.find((x) => slots[x] == null && !join.some((k) => KNOWN_LINES[k]?.slot === x && !slots.includes(k)));
		slots[i ?? slots.indexOf(null)] = g;
	}
	const used = new Set(FIXED.map((l) => l.code));
	const codeFor = (name, want) => {
		for (const c of [want, ...name.replace(/^App /, '').toUpperCase().replace(/[^A-Z0-9]/g, ''), ...'123456789']) {
			if (c && !used.has(c)) return used.add(c), c;
		}
		return '?';
	};
	const lines = [];
	slots.forEach((g, slot) => {
		if (!g) return;
		const info = groups.get(g) ?? { members: new Set(), apps: new Set() };
		const known = KNOWN_LINES[g];
		let name, kind = 'bot', note;
		if (known) ({ name, kind, note } = known);
		else if (g[0] === 'c') {
			const who = nfd[info.creator] ?? CREATOR_NAMES[info.creator];
			const n = info.apps.size || info.members.size;
			name = who ? who + (n > 1 ? ` (${n} contracts)` : '') : n > 1 ? `${shortOf(info.creator)} bots` : `App ${[...info.apps][0] ?? '?'}`;
			note = `${n} contract${n === 1 ? '' : 's'} from creator ${shortOf(info.creator)}`;
		} else if (g[0] === 'a') {
			name = info.apps.size ? `App ${[...info.apps][0]}` : shortOf([...info.members][0] ?? '?');
			note = 'A trading contract';
		} else {
			const w = [...info.members][0] ?? '';
			name = nfd[w] ?? shortOf(w);
			note = 'A wallet trading 200+ times a week';
		}
		lines.push({ key: g, name, kind, code: codeFor(name, known?.code), note, slot });
	});
	const named = new Set(lines.map((l) => l.key));
	return { lines: [...lines, ...FIXED], lineOf: (g) => (named.has(g) ? g : g === 'wallets' ? 'wallets' : 'bots') };
}

/**
 * Resolve unknown contract callers to their app id (and creator), a few per run.
 * A swap's txId is the top-level transaction; its application id is the contract
 * that made the call. Some txIds in the pact.fi feed don't resolve; those are
 * retried with another swap from the same sender later.
 */
export async function resolveActors(state, getJSON, idx, max = 12) {
	const todo = Object.entries(state.mk.actors).filter(([a, m]) => m.inner && m.app == null && !KNOWN[a] && (m.tries ?? 0) < 4 && m.tx);
	let done = 0;
	for (const [addr, m] of todo.slice(0, max)) {
		m.tries = (m.tries ?? 0) + 1;
		try {
			const j = await getJSON(`${idx}/v2/transactions/${m.tx}`);
			const tx = j.transaction ?? {};
			const id = tx['application-transaction']?.['application-id'];
			if (!id) continue;
			m.app = id;
			m.outer = tx.sender ?? null;
			if (app(id) !== addr && m.outer) m.via = m.outer; // swap made by an app it called, not the app itself
			try {
				const a = await getJSON(`${idx.replace('-idx', '-api')}/v2/applications/${id}`);
				m.creator = a.params?.creator ?? null;
			} catch {
				/* creator is a nice-to-have */
			}
			done++;
		} catch {
			/* txId not indexed under that id; try another swap's txId next time */
			m.tx = null;
		}
	}
	return done;
}

/** NFD names for the addresses that name lines (creators, bot wallets); each re-checked weekly. */
export async function resolveNames(state, getJSON, addrs) {
	const nfd = (state.mk.nfd ??= {});
	const now = Math.floor(Date.now() / 1000);
	const todo = [...new Set(addrs)].filter((a) => a && a.length === 58 && !(nfd[a] && now - nfd[a][1] < 7 * 86400)).slice(0, 20);
	if (!todo.length) return 0;
	let found = {};
	try {
		found = (await getJSON('https://api.nf.domains/nfd/lookup?' + todo.map((a) => 'address=' + a).join('&') + '&view=tiny')) ?? {};
	} catch (e) {
		if (!/HTTP 404/.test(String(e.message))) throw e; // 404 = none of them has an NFD
	}
	for (const a of todo) nfd[a] = [found[a]?.name ?? null, now];
	return todo.length;
}
