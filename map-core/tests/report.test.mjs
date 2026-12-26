import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { LIMITS, REPORT_URL, charCount, reportBody, sendReport } from '../report.js';

const base = { tool: 'boardstat', pageUrl: 'https://www.beta.nyc/boardstat/', description: ' Wrong total ' };

test('a report holds only the fields the server knows, and no empty ones', () => {
	assert.deepEqual(reportBody(base), { schema: 'betanyc-data-issue/1', tool: 'boardstat', kind: 'problem-report', page_url: 'https://www.beta.nyc/boardstat/', description: 'Wrong total', website: '' });
	const full = reportBody({ ...base, record: 'map', name: ' ', email: 'a@b.c', website: 'spam', creditOk: false });
	assert.deepEqual([full.record, full.contact, full.website, full.credit_ok], ['map', { email: 'a@b.c' }, 'spam', false]);
});

test('missing or too long is caught, counted as the server counts', () => {
	assert.throws(() => reportBody({ ...base, description: '  ' }), { name: 'RangeError', message: 'description' });
	assert.throws(() => reportBody({ ...base, record: 'x'.repeat(LIMITS.record + 1) }), { message: 'record' });
	assert.throws(() => reportBody({ ...base, pageUrl: '' }), { message: 'page_url' });
	assert.equal(charCount(' 🚲🚲 '), 2);
	assert.equal(charCount('ﷺ'), 18, 'one letter that the server writes out as 18');
});

test('the page address: no # and no ? part, except the parameters a site names', () => {
	const sent = (pageUrl, keep) => reportBody({ ...base, pageUrl, keep }).page_url;
	const page = 'https://www.beta.nyc/boardstat/address.html';
	assert.equal(sent(`  ${page}?addr=123%20Example%20St&geo=cd&id=3#40.7,-74 `), page);
	assert.equal(sent(`${page}?addr=1+Main+St&geo=cd&type=Noise%20-%20Street&%67eo=x`, ['geo', 'type']), `${page}?geo=cd&type=Noise%20-%20Street&%67eo=x`);
	for (const no of ['not a page', 'javascript:alert(1)', undefined]) assert.throws(() => sent(no), { message: 'page_url' });
});

test('a name or email never stops a report: missing is left out, too long is cut', () => {
	assert.equal('contact' in reportBody({ ...base, name: undefined, email: null }), false);
	assert.deepEqual(reportBody({ ...base, name: 'n'.repeat(120), email: 'e'.repeat(300) }).contact, { name: 'n'.repeat(100), email: 'e'.repeat(200) });
	const sent = (name) => reportBody({ ...base, name }).contact.name;
	assert.equal(sent('🚲'.repeat(60)), '🚲'.repeat(60), '60 characters, though JavaScript counts 120');
	assert.equal(sent('🚲'.repeat(120)), '🚲'.repeat(100));
	assert.equal(sent(`${'n'.repeat(98)}👩‍🚒 and more`), 'n'.repeat(98), 'an emoji made of three is kept whole or left out');
	assert.equal(charCount(sent('ﷺ'.repeat(20))), 100, 'one letter that the server writes out as 18');
	assert.equal(sent(' ﬁne '), 'ﬁne', 'short enough: sent as it was typed');
});

test('sending: what the answer means, and never an error', async () => {
	let sent;
	const send = (status, headers) => sendReport(reportBody(base), { fetch: async (url, init) => { sent = { url, init }; return new Response(null, { status, headers }); } });
	assert.deepEqual(await send(201), { kind: 'sent', retryAfter: null });
	assert.equal(sent.url, REPORT_URL);
	assert.deepEqual([sent.init.method, sent.init.mode, sent.init.credentials, sent.init.cache, sent.init.referrerPolicy, sent.init.headers], ['POST', 'cors', 'omit', 'no-store', 'no-referrer', { 'Content-Type': 'application/json' }]);
	assert.deepEqual(await send(429, { 'Retry-After': '120' }), { kind: 'busy', retryAfter: 120 });
	assert.deepEqual(await send(429, { 'Retry-After': 'soon' }), { kind: 'busy', retryAfter: null });
	const later = await send(429, { 'Retry-After': new Date(Date.now() + 90_000).toUTCString() });
	assert.ok(later.retryAfter > 85 && later.retryAfter <= 90, 'a date works too');
	assert.equal((await send(403)).kind, 'failed');
	const never = (_, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
	const alive = setTimeout(() => {}, 5000); // the time limit alone does not keep Node running
	assert.equal((await sendReport(reportBody(base), { fetch: never, timeoutMs: 20 })).kind, 'failed', 'a server that never answers');
	clearTimeout(alive);
	assert.equal((await sendReport(reportBody(base), { fetch: async () => { throw new TypeError('off'); } })).kind, 'failed');
});

test('visit counter: sends the page, never the ?question or the #place, and only from live sites', () => {
	const mod = { exports: {} };
	vm.runInNewContext(readFileSync(new URL('../betanyc-count.js', import.meta.url), 'utf8'), { module: mod, URL });
	const c = mod.exports;
	assert.equal(c.cleanPath('https://bikestat.beta.nyc/?address=1+Main+St#/?lat=40.7'), 'bikestat.beta.nyc/');
	assert.equal(c.cleanReferrer('https://www.google.com/search?q=1+Main+St', 'bikestat.beta.nyc'), 'https://www.google.com/');
	assert.equal(c.countUrl({ p: 'a/b', t: 'A & B', r: '', b: 0 }), 'https://betanyc.goatcounter.com/count?p=a%2Fb&t=A%20%26%20B&b=0');
	assert.deepEqual(['beta.nyc', 'slam.beta.nyc', 'localhost', 'notbeta.nyc', 'beta.nyc.evil.com'].map((h) => c.LIVE.test(h)), [true, true, false, false, false]);
});

test('visit counter: BikeStat runs the same file', () => {
	const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
	assert.equal(read('../../site/static/js/betanyc-count.js'), read('../betanyc-count.js'));
});
