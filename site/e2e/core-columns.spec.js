// The shared 3D columns (map-core/columns.js) on a real graphics card: what is drawn is what a tap finds, and they
// come back after the browser takes the graphics card away, as phones do to a page in the background.
import { test, expect } from '@playwright/test';

const files = { 'columns.js': '../map-core/columns.js' };
for (const f of ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs']) files[f] = `node_modules/maplibre-gl/dist/${f}`;

test.beforeEach(async ({ page }, info) => {
	test.skip(!['desktop', 'webkit', 'firefox'].includes(info.project.name), 'the same drawing at any size');
	await page.route('**/core/**', (route) => {
		const name = new URL(route.request().url()).pathname.split('/').pop();
		return name ? route.fulfill({ path: files[name], contentType: 'text/javascript' })
			: route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{margin:0}#m{width:800px;height:600px}</style><div id="m"></div>' });
	});
	await page.goto('/core/');
	await page.evaluate(async () => {
		const ml = await import('/core/maplibre-gl.mjs'), core = await import('/core/columns.js');
		ml.setWorkerUrl(new URL('/core/maplibre-gl-worker.mjs', location.href).href);
		const layers = ['under', 'over'].map((id) => ({ id, type: 'background', paint: { 'background-color': '#000', 'background-opacity': id === 'under' ? 1 : 0 } }));
		const map = new ml.Map({ container: 'm', style: { version: 8, sources: {}, layers }, center: [-74, 40.7], zoom: 14, pitch: 55, pixelRatio: 1, canvasContextAttributes: { preserveDrawingBuffer: true, antialias: false } });
		await map.once('load');
		const layer = core.columnLayer({ id: 'cols', colors: ['#ff0000', '#00ff00', '#0000ff'], size: (n, h) => core.diskSize(n, h, 1) });
		map.addLayer(layer, 'over');
		const spot = (x, y, n, color) => { const { lng: lon, lat } = map.unproject([x, y]); return { lon, lat, n, runs: [[color, n]], color }; };
		let shot = new Uint8Array(800 * 600 * 4);
		const frame = async () => {
			map.triggerRepaint();
			await map.once('render');
			const gl = map.getCanvas().getContext('webgl2');
			gl.readPixels(0, 0, 800, 600, gl.RGBA, gl.UNSIGNED_BYTE, shot);
		};
		/** The main color of a pixel of the last frame, 0 to 2, or -1 for the dark ground. */
		const seen = (x, y) => {
			const at = ((599 - y) * 800 + x) * 4, b = shot.subarray(at, at + 3);
			const top = Math.max(b[0], b[1], b[2]);
			return top < 20 ? -1 : [b[0], b[1], b[2]].indexOf(top);
		};
		Object.assign(window, { core, map, layer, spot, frame, seen });
	});
});

test('a tap finds the column that is seen there', async ({ page }) => {
	const r = await page.evaluate(async () => {
		// a tall one behind a short one, and a crowd that stands in and through each other
		const set = [spot(400, 300, 45, 0), spot(400, 320, 5, 1)];
		let seed = 5;
		const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 400; i++) set.push(spot(100 + random() * 600, 100 + random() * 450, Math.ceil(random() * 45), i % 3));
		layer.set(set);
		await frame();
		let same = 0, columns = 0;
		const wrong = [];
		for (let x = 60; x < 740; x += 3) for (let y = 40; y < 580; y += 3) {
			const want = seen(x, y), got = layer.hit(x + 0.5, y + 0.5)?.color ?? -1;
			if (want >= 0) columns++;
			if (want === got) same++;
			// a pixel on the very edge can go either way; one whose neighbors are all like it cannot
			else if ([[1, 0], [-1, 0], [0, 1], [0, -1]].every(([a, b]) => seen(x + a, y + b) === want)) wrong.push([x, y, want, got]);
		}
		layer.set(set.slice(0, 2));
		await frame();
		return { same, columns, wrong, tall: [seen(400, 300), layer.hit(400.5, 300.5, 8).color], short: [seen(400, 315), layer.hit(400.5, 315.5, 8).color], beside: [layer.hit(410, 280), layer.hit(410, 280, 8)?.color] };
	});
	expect(r.tall).toEqual([0, 0]);
	expect(r.short).toEqual([1, 1]);
	expect(r.beside).toEqual([null, 0]);
	expect(r.columns).toBeGreaterThan(5000);
	expect(r.same).toBeGreaterThan(40000);
	expect(r.wrong).toEqual([]);
});

test('the disks: a dark seam between them, a brighter lid, a shaded side', async ({ page }) => {
	const red = await page.evaluate(async () => {
		layer.set([spot(400, 300, 10, 0)]);
		await frame();
		const gl = map.getCanvas().getContext('webgl2'), b = new Uint8Array(4 * 60);
		gl.readPixels(400, 599 - 310, 1, 60, gl.RGBA, gl.UNSIGNED_BYTE, b);
		return Array.from({ length: 60 }, (_, i) => b[4 * i]);
	});
	const side = red.filter((v) => v > 0);
	expect(side.length).toBeGreaterThan(25); // about 10 disks of 3.75 px, seen at a slant
	const dips = side.filter((v, i) => v < 180 && !(side[i - 1] < 180)).length;
	expect(dips).toBeGreaterThanOrEqual(8); // a seam under each disk but the last, give or take one lost between pixels
	expect(Math.max(...side.slice(-3))).toBe(255); // the lid
	expect(Math.min(...side)).toBeGreaterThan(100);
});

test('several column layers come back in their own places, whichever was made first', async ({ page }) => {
	const r = await page.evaluate(async () => {
		map.removeLayer('cols');
		const make = (id) => core.columnLayer({ id, colors: ['#ff0000'], size: (n, h) => core.diskSize(n, h, 1) });
		map.addLayer(make('red'), 'over');
		map.addLayer(make('green'), 'over');
		map.addLayer(make('blue'), 'red'); // made last, lowest
		map.addLayer(make('top'));
		const ext = map.getCanvas().getContext('webgl2').getExtension('WEBGL_lose_context'), orders = [map.getLayersOrder()];
		for (let i = 0; i < 2; i++) {
			const lost = map.once('webglcontextlost');
			ext.loseContext();
			await lost;
			await new Promise((ok) => setTimeout(ok, 100));
			const back = map.once('webglcontextrestored');
			ext.restoreContext();
			await back;
			await map.once('idle');
			orders.push(map.getLayersOrder());
		}
		return orders;
	});
	const order = ['under', 'blue', 'red', 'green', 'over', 'top'];
	expect(r).toEqual([order, order, order]);
});

test('a new style drops the columns: no answers, nothing left behind, and they can be added again', async ({ page }) => {
	const r = await page.evaluate(async () => {
		const gl = map.getCanvas().getContext('webgl2'), box = map.getContainer();
		const held = new Set(); // what our layer holds on the graphics card, and its listeners on the page
		for (const [make, drop] of [['createProgram', 'deleteProgram'], ['createBuffer', 'deleteBuffer'], ['createVertexArray', 'deleteVertexArray']]) {
			const [m, d] = [gl[make], gl[drop]];
			gl[make] = function () { const x = m.call(this); if (new Error().stack.includes('columns.js')) held.add(x); return x; };
			gl[drop] = function (x) { held.delete(x); d.call(this, x); };
		}
		let listeners = 0;
		const [on, off] = [box.addEventListener, box.removeEventListener];
		box.addEventListener = function (type, ...a) { if (type === 'webglcontextlost') listeners++; on.call(this, type, ...a); };
		box.removeEventListener = function (type, ...a) { if (type === 'webglcontextlost') listeners--; off.call(this, type, ...a); };
		map.removeLayer('cols');
		listeners = 0;
		const one = core.columnLayer({ id: 'cols', colors: ['#ff0000'], size: (n, h) => core.diskSize(n, h, 1) }), c = spot(400, 300, 10, 0);
		one.set([c]);
		const style = () => ({ version: 8, sources: {}, layers: [{ id: 'under', type: 'background', paint: { 'background-color': '#000' } }] });
		const state = () => [!!one.hit(400.5, 290.5), !!one.ends(c), held.size, listeners];
		const said = {};
		map.addLayer(one);
		await frame();
		said.first = state();
		map.setStyle(style(), { diff: false });
		said.atOnce = state().slice(0, 2);
		await map.once('idle');
		said.gone = state();
		map.addLayer(one);
		await frame();
		said.again = state();
		map.setStyle(style(), { diff: false });
		map.once('style.load', () => map.addLayer(one)); // as a page does
		await map.once('idle');
		await frame();
		said.sameTick = [...state(), seen(400, 290)];
		map.setStyle(style(), { diff: false });
		await map.once('style.load');
		map.addLayer({ ...one, id: 'cols', onAdd() {}, render() {}, onRemove() {} }); // another layer with the same name
		await frame();
		said.other = state();
		map.removeLayer('cols');
		map.addLayer(one);
		await frame();
		map.remove();
		said.noMap = state().slice(0, 2).concat(listeners);
		return said;
	});
	expect(r).toEqual({
		first: [true, true, 4, 1], atOnce: [false, false], gone: [false, false, 0, 0], again: [true, true, 4, 1],
		sameTick: [true, true, 4, 1, 0], other: [false, false, 0, 0], noMap: [false, false, 0]
	});
});

test('hidden, moved and shown again: no answer from the old view', async ({ page }) => {
	const r = await page.evaluate(async () => {
		layer.set([spot(400, 300, 10, 2)]);
		await frame();
		const before = layer.hit(400.5, 290.5)?.color;
		map.setLayoutProperty('cols', 'visibility', 'none');
		await frame();
		map.panBy([200, 0], { duration: 0 });
		await frame();
		map.setLayoutProperty('cols', 'visibility', 'visible');
		const early = layer.hit(400.5, 290.5);
		await frame();
		return { before, early, old: layer.hit(400.5, 290.5), now: layer.hit(200.5, 290.5)?.color };
	});
	expect(r).toEqual({ before: 2, early: null, old: null, now: 2 });
});

test('the columns come back after the graphics card is lost, in place, seen or hidden as before', async ({ page }) => {
	const lose = () => page.evaluate(async () => {
		const ext = map.getCanvas().getContext('webgl2').getExtension('WEBGL_lose_context');
		const lost = map.once('webglcontextlost');
		ext.loseContext();
		await lost;
		await new Promise((ok) => setTimeout(ok, 100));
		const back = map.once('webglcontextrestored');
		ext.restoreContext();
		await back;
		await map.once('idle');
		await frame();
		return { order: map.getLayersOrder(), seen: seen(400, 290), hit: layer.hit(400.5, 290.5)?.color };
	});
	await page.evaluate(async () => { layer.set([spot(400, 300, 10, 2)]); await frame(); });
	const there = { order: ['under', 'cols', 'over'], seen: 2, hit: 2 };
	expect(await lose()).toEqual(there);
	expect(await lose(), 'and a second time').toEqual(there);
	await page.evaluate(() => map.setLayoutProperty('cols', 'visibility', 'none'));
	expect(await lose()).toEqual({ order: ['under', 'cols', 'over'], seen: -1, hit: undefined });
	await page.evaluate(async () => { map.setLayoutProperty('cols', 'visibility', 'visible'); await frame(); });
	expect(await page.evaluate(() => [seen(400, 290), layer.hit(400.5, 290.5).color])).toEqual([2, 2]);
	await page.evaluate(() => { map.removeLayer('cols'); });
	expect(await lose(), 'taken off by the page: it stays off').toMatchObject({ order: ['under', 'over'], seen: -1 });
});
