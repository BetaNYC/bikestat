// DuckDB in the browser, reading the summons Parquet files. From Crash Mapper's site/src/lib/db.js
// (BetaNYC/crash-mapper-nyc), minus the address file and the parking layer.
// Setup follows the duckdb-wasm README's Vite recipe (manual bundles via ?url imports).
import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';

/** @type {Promise<import('@duckdb/duckdb-wasm').AsyncDuckDBConnection> | null} */
let ready = null;
/** @type {import('@duckdb/duckdb-wasm').AsyncDuckDB} */
let dbRef;

export function connect() {
	if (ready) return ready;
	ready = (async () => {
		const bundle = await duckdb.selectBundle({
			mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
			eh: { mainModule: ehWasm, mainWorker: ehWorker }
		});
		const worker = new Worker(/** @type {string} */ (bundle.mainWorker));
		const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
		await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
		dbRef = db;
		return db.connect();
	})();
	return ready;
}

/**
 * Download a whole Parquet file and hand DuckDB the bytes. GitHub Pages sends .parquet files
 * gzip-compressed, so its Content-Length is the compressed size and DuckDB's HTTP reader reads
 * the footer from the wrong place (Crash Mapper found this). fetch() undoes the gzip.
 */
async function registerWhole(name, path) {
	const res = await fetch(new URL(path, location.href).href);
	if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
	await dbRef.registerFileBuffer(name, new Uint8Array(await res.arrayBuffer()));
}

// One file per year (data/summons/2018.parquet ...), loaded into the table `summons` the first
// time the date filter reaches that year. After that every filter change is a local query.
const loaded = new Set();
let chain = Promise.resolve();

/** Make sure `summons` holds these years. Calls queue up, so a year loads once. */
export function loadYears(dataDir, years) {
	chain = chain.then(async () => {
		const todo = years.filter((y) => !loaded.has(y));
		if (!todo.length) return;
		const conn = await connect();
		const names = todo.map((y) => `summons-${y}.parquet`);
		await Promise.all(todo.map((y, i) => registerWhole(names[i], `${dataDir}summons/${y}.parquet`)));
		const src = `SELECT * FROM read_parquet([${names.map((n) => `'${n}'`).join(',')}])`;
		await conn.query(loaded.size ? `INSERT INTO summons ${src}` : `CREATE TABLE summons AS ${src}`);
		for (const n of names) await dbRef.dropFile(n); // the table holds the rows now
		for (const y of todo) loaded.add(y);
	});
	return chain;
}

/** Years from "YYYY-MM" to "YYYY-MM", inclusive, that the data has. */
export const yearsBetween = (s, e, have = null) => {
	const out = [];
	for (let y = +s.slice(0, 4); y <= +e.slice(0, 4); y++) if (!have || have.includes(y)) out.push(y);
	return out;
};

/** Run SQL, return plain objects (BigInt turned into Number). */
export async function query(sql) {
	const conn = await connect();
	const t = await conn.query(sql);
	return t.toArray().map((r) => {
		const o = r.toJSON();
		for (const k in o) if (typeof o[k] === 'bigint') o[k] = Number(o[k]);
		return o;
	});
}
