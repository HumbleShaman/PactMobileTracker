// Opens scriptable/live.html standalone (as GitHub Pages serves it), walks every
// tab at desktop and phone width in light and dark, checks the "since you last
// checked" baseline round-trip, and screenshots into preview/.
//
//   node test/desktop.mjs [dataDir]
//
// With a dataDir (a collector output folder holding feed.json + market.json),
// the page reads those instead of the live `data` branch, e.g. after
// `node collector/collect.mjs /tmp/pmt` to try collector changes before pushing.
import { chromium } from 'file:///C:/Users/akotu/PactBetaFun/frontend/node_modules/playwright/index.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes, pbkdf2Sync, createCipheriv } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const url = pathToFileURL(path.resolve('scriptable/live.html')).href;
const dataDir = process.argv[2];
const TABS = ['overview', 'flow', 'pools', 'liq', 'tokens', 'gap'];
mkdirSync('preview', { recursive: true });

// The browser view is password-locked (Vault in live.html). Serve a throwaway vault that opens with TEST_PASS,
// sealed the way treasury/vault.mjs seals the real one (few PBKDF2 rounds, so the test stays quick).
const TEST_PASS = 'desktop test';
const vault = (() => {
	const salt = randomBytes(16), iv = randomBytes(12), iter = 1000;
	const c = createCipheriv('aes-256-gcm', pbkdf2Sync(TEST_PASS, salt, iter, 32, 'sha256'), iv);
	const ct = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify({ ledger: [] })))), c.final(), c.getAuthTag()]);
	return JSON.stringify({ v: 1, iter, salt: salt.toString('base64'), iv: iv.toString('base64'), gz: true, ct: ct.toString('base64') });
})();

const browser = await chromium.launch();
const errs = [];
async function open(ctx, hash) {
	if (dataDir) {
		await ctx.route('https://raw.githubusercontent.com/HumbleShaman/PactMobileTracker/data/**', (r) =>
			r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(path.join(dataDir, r.request().url().split('/').pop())) })
		);
	}
	// Serve the self-hosted font from the working tree (GitHub Pages only has it after a push).
	await ctx.route('https://humbleshaman.github.io/PactMobileTracker/scriptable/fonts/**', (r) =>
		r.fulfill({ status: 200, contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(path.join('scriptable/fonts', r.request().url().split('/').pop())) })
	);
	await ctx.route('https://raw.githubusercontent.com/HumbleShaman/PactMobileTracker/vault/**', (r) =>
		/treasury\.enc\.json/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: vault }) : r.fulfill({ status: 404, body: '' })
	);
	const p = await ctx.newPage();
	p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
	p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
	await p.goto(url + '#' + hash);
	// Locked: type the password (a remembered key from an earlier open in this context unlocks by itself).
	await p.waitForFunction(() => { const l = document.getElementById('siteLock'); return (l && !l.hidden && !l.querySelector('.vl-go').disabled) || !document.documentElement.classList.contains('vault-locked'); }, null, { timeout: 30000 });
	if (await p.evaluate(() => document.documentElement.classList.contains('vault-locked'))) {
		await p.fill('#vlPass', TEST_PASS);
		await p.click('.vl-go');
	}
	await p.waitForFunction(() => window.__pactState && window.__pactState(), null, { timeout: 180000 });
	await p.waitForTimeout(2500);
	return p;
}

for (const [w, scheme] of [[1440, 'light'], [1440, 'dark'], [390, 'light']]) {
	const ctx = await browser.newContext({ viewport: { width: w, height: w > 600 ? 900 : 844 }, deviceScaleFactor: w > 600 ? 1 : 2, colorScheme: scheme });
	const p = await open(ctx, 'overview');
	for (const t of TABS) {
		await p.evaluate((t) => (location.hash = t), t);
		await p.waitForTimeout(t === 'tokens' ? 2500 : 900);
		const empty = await p.$$eval('#v-' + t + ' .empty', (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent));
		if (empty.length) console.log(`${t} @${w}: empty states → ${empty.join(' | ')}`);
		await p.screenshot({ path: `preview/${t}-${w}-${scheme}.png`, fullPage: true });
	}
	await ctx.close();
}

// Baseline round-trip: leave (saves), rewind the saved total by $12.34, reopen.
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await open(ctx, 'overview');
await p1.close();
await ctx.addInitScript(() => {
	const k = 'pactTracker.base.v1';
	const s = JSON.parse(localStorage.getItem(k) || 'null');
	if (!s) throw new Error('no saved baseline after leaving');
	if (sessionStorage.getItem('rewound')) return;
	sessionStorage.setItem('rewound', '1');
	s.total -= 12.34;
	s.at -= 2 * 3600e3;
	localStorage.setItem(k, JSON.stringify(s));
});
const p2 = await open(ctx, 'overview');
console.log('since last checked:', (await p2.textContent('#gain')) || '(none)');
console.log('errors:', errs.length ? errs.join('\n') : 'none');
await browser.close();
