// The same site? Opens the same links in two builds, side by side, and compares every word in the panel, the link the
// page writes, the map's place, tilt and turn, what is drawn, and the picture, pixel by pixel.
// A picture passes with up to 1% of its pixels different.
//   node scripts/same_site.mjs <old build> <new build> [--shots folder] [--only name]... [--size 390x844] [--csv]
// The street map is a stand-in with no tiles, so the City's server is not asked and the pictures can be compared.
// --csv also presses "Download" on a few links and compares the files byte for byte.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import { parseArgs } from 'node:util';
const { chromium } = createRequire(new URL('../site/package.json', import.meta.url))('@playwright/test');

const { values: opt, positionals: builds } = parseArgs({ allowPositionals: true, options: { shots: { type: 'string' }, only: { type: 'string', multiple: true }, size: { type: 'string', default: '1440x900' }, csv: { type: 'boolean' } } });
const STYLE = readFileSync(new URL('../site/tests/fixtures/city_basemap_root.json', import.meta.url), 'utf8');
const TYPE = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', geojson: 'application/geo+json', svg: 'image/svg+xml', png: 'image/png', wasm: 'application/wasm' };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// Links people have: shared from version 1.0 and before, by hand, and broken ones.
const Z = 'lat=40.75&lng=-73.99&zoom=15';
const LINKS = {
	plain: '', months: '#/?start=2026-03&end=2026-04', 'all years': '#/?start=2018-01&end=2026-09&geo=citywide',
	borough: '#/?start=2026-01&end=2026-09&geo=borough&id=1', 'bronx, all years': '#/?start=2018-01&end=2026-09&geo=borough&id=2',
	'community board': '#/?start=2024-01&end=2026-09&geo=community_board&id=101&veh=EBIKE,MOPED', council: '#/?geo=city_council&id=9', assembly: '#/?geo=assembly&id=70',
	senate: '#/?geo=senate&id=29', precinct: '#/?geo=nypd_precinct&id=23&start=2025-01', neighborhood: '#/?geo=neighborhood&id=East+Harlem+%28North%29',
	'kind, none picked': '#/?geo=city_council', 'one vehicle': '#/?veh=MOPED', 'no vehicle': '#/?veh=', 'old law name': '#/?code=NYCTRR%20406B1', 'state code': '#/?code=VTL%201111D1C&start=2019-01',
	'code not in the data': '#/?code=ABC%20123', chips: `#/?${Z}`, 'chips, all years': `#/?start=2018-01&end=2026-09&${Z}`, tilted: `#/?${Z}&pitch=60`, 'tilted and turned': `#/?${Z}&pitch=45&bearing=30&start=2025-01`,
	'tilted, area': '#/?geo=community_board&id=111&pitch=50&bearing=-20&lat=40.79&lng=-73.94&zoom=13', retired: `#/?retired=1&${Z}`, 'deaths and ghost bikes': '#/?ctx=1&lat=40.7&lng=-73.95&zoom=12',
	'old context link': '#/?ctx=deaths,ghosts&lat=40.7&lng=-73.95&zoom=14', 'station houses': `#/?sh=1&${Z}`, everything: `#/?retired=1&ctx=1&sh=1&veh=BIKE,EBIKE&code=NYC%20406B1&start=2023-05&end=2026-02&${Z}&pitch=40`,
	'color set 3': `#/?pal=3&${Z}`, 'dates outside the data': '#/?start=1999-01&end=2050-12', 'dates the wrong way round': '#/?start=2026-05&end=2025-02', 'not a place in New York': '#/?lat=51.5&lng=0&zoom=12',
	nonsense: '#/?start=x&geo=mars&id=%3Cb%3E&veh=CAR&pitch=900', 'grid, zoomed': '#/?lat=40.68&lng=-73.95&zoom=12.2'
};
const CSV = ['community board', 'chips', 'borough', 'old law name', 'all years'];

/** Like GitHub Pages: gzip, ten minutes. */
const serve = (dir, port) => new Promise((ok) => {
	const s = createServer((req, res) => {
		let p = join(resolve(dir), decodeURIComponent(new URL(req.url, 'http://x').pathname));
		if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
		if (!existsSync(p)) return res.writeHead(404).end();
		res.writeHead(200, { 'Content-Type': TYPE[p.split('.').pop()] ?? 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=600' });
		createReadStream(p).pipe(createGzip()).pipe(res);
	}).listen(port, '127.0.0.1', () => ok(s));
});

async function look(browser, port, name, hash) {
	const [width, height] = opt.size.split('x').map(Number);
	const page = await browser.newPage({ viewport: { width, height }, acceptDownloads: true });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.route(/tiles\.arcgis\.com/, (r) => { const u = r.request().url(); return u.endsWith('.png') ? r.fulfill({ contentType: 'image/png', body: PIXEL }) : u.endsWith('.pbf') ? r.fulfill({ contentType: 'application/x-protobuf', body: '' }) : r.fulfill({ contentType: 'application/json', body: u.endsWith('root.json') ? STYLE : '{}' }); });
	await page.goto(`http://127.0.0.1:${port}/${hash}`);
	await page.waitForFunction(() => /\d/.test(document.querySelector('.stats .big')?.textContent ?? '') && document.querySelector('#map-tips'), null, { timeout: 60_000 });
	await page.waitForLoadState('networkidle');
	await page.evaluate(async () => { const m = window.__bikestat_map; for (let calm = 0; calm < 5; ) { await new Promise((ok) => setTimeout(ok, 100)); calm = m.loaded() && !m.isMoving() ? calm + 1 : 0; } });
	const out = await page.evaluate(() => {
		const m = window.__bikestat_map, r = (v) => Math.round(v * 1e4) / 1e4, c = m.getCenter();
		const words = (sel) => [...document.querySelectorAll(sel)].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | ');
		const { mode, view, points, drawn } = window.__bikestat_draw;
		return {
			panel: words('#panel').replace(/^\s*(Hide filters|Map options a prototype .*? other things) /, '').trim(), // its top changed in #49
			legend: words('.legend'), tip: words('#map-tips'), said: words('main > [role=status]'), chips: words('.applied'),
			link: location.hash, place: [r(c.lng), r(c.lat), r(m.getZoom()), r(m.getPitch()), r(m.getBearing())].join(' '),
			drawing: { mode, view, points, drawn },
			layers: m.getStyle().layers.filter((l) => l.source && l.source !== 'esri' && l.layout?.visibility !== 'none').map((l) => `${l.id}:${m.queryRenderedFeatures({ layers: [l.id] }).length}`).filter((l) => !l.endsWith(':0')).join(' ')
		};
	});
	out.errors = errors.join(' ');
	const shot = await page.screenshot(opt.shots ? { path: join(opt.shots, `${opt.size}-${name.replace(/\W+/g, '-')}-${port}.png`) } : {});
	let csv = null;
	if (opt.csv && CSV.includes(name)) {
		const [file] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.getByRole('button', { name: /Download these/ }).click()]);
		csv = { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
	}
	await page.close();
	return { out, shot, csv };
}

/** Pixels that differ by more than a hair (a rounding step in how a color is mixed). */
const pixels = (page, a, b) => page.evaluate(async (two) => {
	const [x, y] = await Promise.all(two.map(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; }));
	let n = 0;
	for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 6) n++;
	return n;
}, [a.toString('base64'), b.toString('base64')]);

if (opt.shots) mkdirSync(opt.shots, { recursive: true });
const servers = await Promise.all(builds.map((d, i) => serve(d, 5131 + i)));
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal'] });
const blank = await browser.newPage();
/** The same, give or take a hair: district lines are kept to 10 cm since 2.0, which moves the map by less than a pixel. */
const close = { place: 0.001, layers: 2 };
const alike = (k, x, y) => {
	if (JSON.stringify(x) === JSON.stringify(y)) return true;
	const [a, b] = [x, y].map((v) => (close[k] ? v.split(/[ :]/) : []));
	return a.length > 0 && a.length === b.length && a.every((v, i) => v === b[i] || Math.abs(v - b[i]) <= close[k]);
};
let bad = 0, n = 0;
for (const [name, hash] of Object.entries(LINKS).filter(([k]) => !opt.only || opt.only.includes(k))) {
	const [a, b] = await Promise.all([look(browser, 5131, name, hash), look(browser, 5132, name, hash)]);
	const diff = Object.keys(a.out).filter((k) => !alike(k, a.out[k], b.out[k]));
	const px = await pixels(blank, a.shot, b.shot);
	const csv = a.csv && (a.csv.name === b.csv.name && a.csv.bytes.equals(b.csv.bytes) ? `, CSV the same (${a.csv.bytes.length.toLocaleString('en-US')} bytes)` : ', CSV DIFFERENT');
	n++;
	if (diff.length || px > opt.size.split('x').reduce((a, b) => a * b, 0.01) || /DIFF/.test(csv ?? '')) bad++;
	console.log(`${diff.length ? 'DIFFERENT' : 'same'}  ${name}: ${b.out.said}; ${px} pixels differ${csv ?? ''}`);
	for (const k of diff) {
		const [x, y] = [a, b].map((s) => (typeof s.out[k] === 'string' ? s.out[k] : JSON.stringify(s.out[k])));
		const i = [...x].findIndex((c, j) => c !== y[j]);
		console.log(`   ${k}\n     old …${x.slice(Math.max(0, i - 60), i + 160)}\n     new …${y.slice(Math.max(0, i - 60), i + 160)}`);
	}
}
console.log(`${n} links, ${bad} with a difference`);
await browser.close();
servers.forEach((s) => s.close());
process.exitCode = bad ? 1 : 0;
