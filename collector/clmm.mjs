// Lifetime clMM volume: every swap in Pact's concentrated-liquidity pools,
// per local day (UTC+7), from the first clMM swap (Nov 4 2026) on.
//
// The market rollups keep 35 days of per-pool day buckets (market.mjs). Each
// run re-adds the clMM pools in every fully covered day still held there, so
// late-indexed swaps and newly listed pools are counted; a day that has aged
// out of the buckets keeps the total it last had here. Pact's whole volume is
// kept per day alongside, for clMM's share.
//
// Which pools are clMM comes from pact.fi's pool list, read hourly; ids only
// ever get added, so a pool that later drops out of the list still counts.

const LIST_EVERY_S = 3600;

const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/** Add any new clMM pools from pact.fi's list (hourly). Returns how many were new. */
export async function refreshClmmPools(state, getJSON, api, chain, nowS) {
	const cl = (state.cl ??= { v: 1, pools: {}, at: 0, days: {} });
	if (nowS - cl.at < LIST_EVERY_S) return 0;
	let n = 0;
	let cursor = null;
	for (let page = 0; page < 10; page++) {
		const j = await getJSON(`${api}/pools?chain=${chain}&protocol=concentrated_liquidity&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
		for (const p of j.data ?? []) {
			if (p.protocol !== 'concentrated_liquidity' || cl.pools[p.poolId]) continue;
			cl.pools[p.poolId] = 1;
			n++;
		}
		cursor = j.meta?.page?.nextCursor;
		if (!cursor || !j.meta?.page?.hasMore) break;
	}
	cl.at = nowS;
	return n;
}

/** Re-add each fully covered market day: [clVolume, clFees, clProtocol, clSwaps, pactVolume]. */
export function tallyClmm(state) {
	const cl = state.cl, mk = state.mk;
	if (!cl || !mk?.days || !Object.keys(cl.pools).length) return;
	// Days before the market backfill's reach are partial; leave those alone.
	const floorMs = mk.bf?.done ? mk.bf.to : mk.bf?.at ?? Infinity;
	for (const [k, B] of Object.entries(mk.days)) {
		if (+k * 1000 < floorMs) continue;
		const r = [0, 0, 0, 0];
		for (const [id, p] of Object.entries(B.p)) {
			if (!cl.pools[id]) continue;
			for (let i = 0; i < 4; i++) r[i] += p[i];
		}
		if (!r[3] && !cl.days[k]) continue;
		cl.days[k] = [round(r[0], 2), round(r[1], 4), round(r[2], 4), r[3], round(B.v[0], 2)];
	}
}

/** Feed section: totals since the first clMM swap, and one row per day from then. */
export function clmmFeed(state) {
	const cl = state.cl;
	if (!cl) return null;
	const rows = Object.entries(cl.days)
		.map(([d, r]) => [+d, ...r])
		.sort((x, y) => x[0] - y[0]);
	const first = rows.findIndex((r) => r[4] > 0);
	if (first < 0) return null;
	const days = rows.slice(first);
	const t = [0, 0, 0, 0, 0];
	for (const r of days) for (let i = 0; i < 5; i++) t[i] += r[i + 1];
	return {
		/** Local day of the first clMM swap. */
		since: days[0][0],
		/** Every clMM pool id: the live view adds swaps in these between collector runs. */
		pools: Object.keys(cl.pools),
		volume: round(t[0], 2),
		fees: round(t[1], 4),
		protocol: round(t[2], 4),
		swaps: t[3],
		/** All Pact volume over the same days, for clMM's share. */
		pactVolume: round(t[4], 2),
		/** [dayStart, clVolume, clFees, clProtocol, clSwaps, pactVolume] per local day, oldest first. */
		days: days.map((r) => [r[0], round(r[1], 2), round(r[2], 2), round(r[3], 2), r[4], round(r[5], 2)])
	};
}
