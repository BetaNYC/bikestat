// Polite loading: one request for each file, a few tries when the connection drops, and honest progress.

/** @typedef {{done: number, total: number}} Progress bytes so far, and in all; total is 0 when nobody knows it */
/**
 * @typedef {{as?: 'json' | 'text' | 'bytes' | ((bytes: Uint8Array) => any), size?: number, onProgress?: (p: Progress) => void, init?: RequestInit}} How
 * as: how to read the file, or your own reader, such as unpack from packed.js. What it gives back is what is kept.
 * size: bytes before gzip, if you know it. Browsers hide the true size of a gzipped file, so without it there may be no total.
 */

const READ = {
	bytes: (/** @type {Uint8Array} */ b) => b,
	text: (/** @type {Uint8Array} */ b) => new TextDecoder().decode(b),
	json: (/** @type {Uint8Array} */ b) => JSON.parse(new TextDecoder().decode(b))
};
/** Worth another try: the server is busy or the line is bad. A 404 is not. */
const AGAIN = [408, 429, 500, 502, 503, 504];
/** The longest a server may ask us to wait before we give up and let the person decide, in ms. */
const LONGEST_WAIT = 10_000;

/** What a failed load throws. `url` says which file; `status` is the server's answer, or 0 for no answer. */
export class LoadError extends Error {
	/** @param {string} url @param {number} status @param {unknown} [cause] */
	constructor(url, status, cause) {
		super(`${url} did not load${status ? ` (HTTP ${status})` : ''}`, { cause });
		this.name = 'LoadError';
		this.url = url;
		this.status = status;
	}
}

/**
 * A loader keeps every file it has read, for as long as the page is open. Asking twice makes one request, also
 * while the first is still on its way. A failure is not kept, so "Try again" can simply ask again.
 * @param {{fetch?: typeof fetch, tries?: number, quietMs?: number, wait?: (ms: number) => Promise<any>}} [o]
 * quietMs: give up on a try when nothing has come for this long. fetch and wait are there for tests.
 */
export function createLoader({ fetch: get = (...a) => globalThis.fetch(...a), tries = 3, quietMs = 20_000, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
	/** @type {Map<string, {file: Promise<any>, tell: Set<(p: Progress) => void>}>} */
	const files = new Map();

	/** One try. @param {string} url @param {How} how @param {(p: Progress) => void} tell @returns {Promise<Uint8Array>} */
	async function once(url, { size = 0, init }, tell) {
		const stop = new AbortController();
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		let timer;
		const alive = () => {
			clearTimeout(timer);
			timer = setTimeout(() => stop.abort(new Error('nothing came for too long')), quietMs);
		};
		try {
			alive();
			const res = await get(url, { ...init, signal: stop.signal });
			if (!res.ok) {
				const after = Number(res.headers.get('Retry-After')) * 1000 || 0;
				res.body?.cancel().catch(() => {});
				throw Object.assign(new LoadError(url, res.status), { after });
			}
			// Content-Length counts the bytes on the wire; we count them after gzip. They only match with no gzip, and a
			// browser does not say so for another site's file (type "cors").
			const total = size || (res.type !== 'cors' && !res.headers.get('Content-Encoding') && Number(res.headers.get('Content-Length'))) || 0;
			const parts = [];
			let done = 0;
			tell({ done, total });
			if (res.body) {
				const reader = res.body.getReader();
				for (;;) {
					const { done: end, value } = await reader.read();
					if (end) break;
					alive();
					parts.push(value);
					done += value.length;
					tell({ done, total: total && Math.max(total, done) });
				}
			}
			const bytes = new Uint8Array(done);
			let at = 0;
			for (const p of parts) {
				bytes.set(p, at);
				at += p.length;
			}
			return bytes;
		} finally {
			clearTimeout(timer);
		}
	}

	/** @param {string} url @param {How} how @param {(p: Progress) => void} tell */
	async function fetchFile(url, how, tell) {
		for (let n = 1; ; n++) {
			/** @type {Uint8Array} */
			let bytes;
			try {
				bytes = await once(url, how, tell);
			} catch (e) {
				const status = e instanceof LoadError ? e.status : 0;
				const pause = Math.max(/** @type {any} */ (e)?.after ?? 0, 500 * 3 ** (n - 1));
				if (n >= tries || (status && !AGAIN.includes(status)) || pause > LONGEST_WAIT) throw e instanceof LoadError ? e : new LoadError(url, 0, e);
				await wait(pause);
				continue;
			}
			const read = typeof how.as === 'function' ? how.as : READ[how.as ?? 'json'];
			try {
				return await read(bytes);
			} catch (e) {
				throw new LoadError(url, 0, e); // the file came, but it is not what we expected
			}
		}
	}

	/** Load one file, or get the one already here. @param {string} url @param {How} [how] @returns {Promise<any>} */
	function load(url, how = {}) {
		let f = files.get(url);
		if (!f) {
			/** @type {Set<(p: Progress) => void>} */
			const tell = new Set();
			f = { tell, file: fetchFile(url, how, (p) => tell.forEach((t) => t(p))) };
			files.set(url, f);
			f.file.then(() => tell.clear(), () => files.delete(url));
		}
		if (how.onProgress) f.tell.add(how.onProgress);
		return f.file;
	}

	/**
	 * Load several files at once, with one progress for all of them. The total is 0 until it is known for every file.
	 * @param {({url: string} & How)[]} list @param {(p: Progress) => void} [onProgress] @returns {Promise<any[]>}
	 */
	function loadAll(list, onProgress = () => {}) {
		const each = list.map((f) => ({ done: 0, total: f.size ?? 0, here: false }));
		const say = () => onProgress({ done: each.reduce((n, p) => n + p.done, 0), total: each.every((p) => p.total || p.here) ? each.reduce((n, p) => n + p.total, 0) : 0 });
		return Promise.all(
			list.map(({ url, ...how }, i) =>
				load(url, { ...how, onProgress: (p) => { each[i] = { ...p, here: false }; say(); } }).then((file) => {
					const n = each[i].done || each[i].total; // no bytes came when it was here already
					each[i] = { done: n, total: n, here: true };
					say();
					return file;
				})
			)
		);
	}

	return { load, loadAll };
}

/**
 * Only the newest answer may draw, so a slow old one cannot cover a new one:
 * const turn = latest(); ... const mine = turn.next(); const rows = await ask(); if (turn.isLatest(mine)) draw(rows);
 */
export function latest() {
	let n = 0;
	return { next: () => ++n, isLatest: (/** @type {number} */ t) => t === n };
}
