import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { LoadError, createLoader, latest } from '../load.js';

/** A server that gives these answers in turn, and remembers what was asked. */
function server(...answers) {
	const asked = [], waits = [];
	const get = async (url, init) => {
		asked.push(url);
		const a = answers.length > 1 ? answers.shift() : answers[0];
		if (a instanceof Error) throw a;
		return typeof a === 'function' ? a(url, init) : a.clone();
	};
	return { asked, waits, ...createLoader({ fetch: get, wait: async (ms) => void waits.push(ms), quietMs: 30 }) };
}
const json = (x, headers = {}) => new Response(JSON.stringify(x), { headers });
const off = () => new TypeError('Failed to fetch');

test('one request for a file, however often and however early it is asked for', async () => {
	const s = server(json({ a: 1 }));
	const [x, y] = await Promise.all([s.load('m.json'), s.load('m.json')]);
	assert.equal(x, y);
	assert.equal(await s.load('m.json'), x);
	assert.deepEqual(s.asked, ['m.json']);
});

test('a dropped line or a busy server is tried again, with a longer wait each time', async () => {
	const s = server(off(), new Response('', { status: 503 }), json([1]));
	assert.deepEqual(await s.load('a'), [1]);
	assert.deepEqual(s.waits, [500, 1500]);
});

test('a missing file is not tried again; the error says which file and why', async () => {
	const s = server(new Response('', { status: 404 }));
	await assert.rejects(s.load('gone.json'), (e) => e instanceof LoadError && e.url === 'gone.json' && e.status === 404);
	assert.equal(s.asked.length, 1);
});

test('the wait can be a date', async () => {
	const s = server(new Response('', { status: 503, headers: { 'Retry-After': new Date(Date.now() + 5000).toUTCString() } }), json(1));
	assert.equal(await s.load('a'), 1);
	assert.ok(s.waits[0] > 3000 && s.waits[0] <= 5000, String(s.waits[0]));
});

/** A server that answers only when told to, and hears when the page hangs up. */
function held() {
	const asked = [];
	const get = (url, { signal }) => new Promise((ok, no) => {
		asked.push({ url, signal, answer: (x) => ok(json(x)) });
		signal.addEventListener('abort', () => no(signal.reason));
	});
	return { asked, ...createLoader({ fetch: get, wait: async () => {} }) };
}

test('stop waiting: before, during, and only the one who asked to', async () => {
	const s = held(), stop = new AbortController(), why = { name: 'AbortError' };
	await assert.rejects(s.load('a', { signal: AbortSignal.abort() }), why);
	assert.equal(s.asked.length, 0, 'never asked');
	const alone = s.load('a', { signal: stop.signal });
	stop.abort();
	await assert.rejects(alone, why);
	assert.equal(s.asked[0].signal.aborted, true, 'the request stops too');
	assert.equal(s.asked.length, 1, 'and is not tried again');

	const again = new AbortController(), said = [];
	const one = s.load('a', { init: { signal: again.signal }, onProgress: (p) => said.push(p) }), two = s.load('a');
	again.abort();
	await assert.rejects(one, why);
	assert.equal(s.asked[1].signal.aborted, false, 'someone else still waits');
	s.asked[1].answer(7);
	assert.equal(await two, 7);
	assert.deepEqual(said, [], 'no progress for the one who left');
	assert.equal(await s.load('a', { signal: new AbortController().signal }), 7, 'and it is kept');
	assert.equal(s.asked.length, 2);
});

test('each reader gets its own format', async () => {
	const s = server(json({ a: 1 }));
	const [object, text] = await Promise.all([s.load('a'), s.load('a', { as: 'text' })]);
	assert.deepEqual([object, text], [{ a: 1 }, '{"a":1}']);
	assert.equal(await s.load('a', { as: 'text' }), text);
	assert.equal(s.asked.length, 2);
});

test('after one of several files fails, nothing more is said', async () => {
	let finish;
	const s = createLoader({ tries: 1, fetch: (url) => (url === 'bad' ? Promise.reject(off()) : new Promise((ok) => { finish = () => ok(json(1)); })) });
	const said = [];
	await assert.rejects(s.loadAll([{ url: 'bad', size: 9 }, { url: 'slow', size: 9 }], (p) => said.push(p)), LoadError);
	const before = said.length;
	finish();
	await s.load('slow');
	assert.equal(said.length, before);
});

test('a file that is here already does not hold on to who asks', async () => {
	setFlagsFromString('--expose-gc');
	const s = server(json(1));
	await s.load('a');
	let who = () => {};
	const gone = new WeakRef(who);
	await s.load('a', { onProgress: who });
	who = null;
	await new Promise((ok) => setTimeout(ok));
	runInNewContext('gc')();
	assert.equal(gone.deref(), undefined);
});

test('it waits as long as the server asks, but a long wait is left to the person', async () => {
	const busy = (s) => new Response('', { status: 429, headers: { 'Retry-After': s } });
	const short = server(busy('4'), json(1));
	assert.equal(await short.load('a'), 1);
	assert.deepEqual(short.waits, [4000]);
	const long = server(busy('600'), json(1));
	await assert.rejects(long.load('a'), { status: 429 });
	assert.deepEqual(long.waits, []);
});

test('"Try again" works: a failure is not kept', async () => {
	const s = server(off(), off(), off(), json('ok'));
	await assert.rejects(s.load('a'), { name: 'LoadError', status: 0 });
	assert.equal(await s.load('a'), 'ok');
	assert.equal(s.asked.length, 4);
});

test('a sign-in page in place of the data is a failure, not data', async () => {
	const s = server(new Response('<!doctype html>'), json(1));
	await assert.rejects(s.load('a'), LoadError);
	assert.equal(await s.load('a'), 1);
});

test('two callers with the same progress function: one stops, the other still hears', async () => {
	let more;
	const s = server(() => new Response(new ReadableStream({ start(c) { more = c; } })));
	const heard = [], tell = (p) => heard.push(p.done), stop = new AbortController();
	const one = s.load('a', { as: 'bytes', onProgress: tell, signal: stop.signal }), two = s.load('a', { as: 'bytes', onProgress: tell });
	stop.abort();
	await assert.rejects(one);
	await new Promise((ok) => setTimeout(ok));
	more.enqueue(new Uint8Array(5));
	more.close();
	assert.equal((await two).length, 5);
	assert.equal(heard.at(-1), 5);
});

test('a line that goes silent is given up, then tried again', async () => {
	const silent = (_, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); signal.addEventListener('abort', () => c.error(signal.reason)); } }));
	const s = server(silent, json(7));
	assert.equal(await s.load('a'), 7);
	assert.equal(s.asked.length, 2);
});

test('progress: bytes after gzip, and a total only when it is true', async () => {
	const run = async (res, how) => {
		const seen = [];
		await server(res).load('a', { as: 'bytes', ...how, onProgress: (p) => seen.push(p) });
		return seen;
	};
	const body = new Uint8Array(100);
	assert.deepEqual((await run(new Response(body, { headers: { 'Content-Length': '100' } }))).at(-1), { done: 100, total: 100 });
	assert.deepEqual((await run(new Response(body, { headers: { 'Content-Length': '20', 'Content-Encoding': 'gzip' } }))).at(-1), { done: 100, total: 0 });
	assert.deepEqual((await run(new Response(body), { size: 200 })).at(-1), { done: 100, total: 200 });
	assert.deepEqual((await run(new Response(body), { size: 50 })).at(-1), { done: 100, total: 100 }, 'never over the total');
});

test('several files: one progress, answers in order, own reader, and files already here', async () => {
	const s = server((url) => new Response(new Uint8Array(url === 'a' ? 10 : 30)));
	const list = [{ url: 'a', size: 10, as: (b) => b.length }, { url: 'b', size: 30, as: (b) => b.length }];
	for (const again of [false, true]) {
		const seen = [];
		assert.deepEqual(await s.loadAll(list, (p) => seen.push(p)), [10, 30]);
		assert.deepEqual(seen.at(-1), { done: 40, total: 40 });
		assert.ok(seen.every((p, i) => p.total === 40 && (!i || p.done >= seen[i - 1].done)), `only goes up${again ? ', second time' : ''}`);
	}
	assert.equal(s.asked.length, 2);
	const seen = [];
	await server(new Response(new Uint8Array(5))).loadAll([{ url: 'x', as: 'bytes' }], (p) => seen.push(p));
	assert.deepEqual([seen[0].total, seen.at(-1)], [0, { done: 5, total: 5 }], 'no total until it is known');
});

test('only the newest answer may draw', () => {
	const turn = latest();
	const a = turn.next(), b = turn.next();
	assert.deepEqual([turn.isLatest(a), turn.isLatest(b)], [false, true]);
});
