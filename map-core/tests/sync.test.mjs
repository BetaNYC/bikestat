import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = fileURLToPath(new URL('..', import.meta.url));

test('sync_core copies one commit, and a change by hand is caught and never lost', (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'map-core-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const from = join(dir, 'from'), site = join(dir, 'site'), core = join(site, 'js/core');
	const git = (...a) => execFileSync('git', ['-C', from, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a]).toString().trim();
	const save = () => { git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
	const sync = (commit, ...a) => spawnSync(process.execPath, [join(from, 'map-core/sync_core.mjs'), commit, site, '--to', 'js/core', ...a], { encoding: 'utf8' });
	const check = () => spawnSync(process.execPath, [join(core, 'check_core.mjs')], { encoding: 'utf8' });
	mkdirSync(from);
	mkdirSync(site);
	cpSync(CORE, join(from, 'map-core'), { recursive: true });
	git('init', '-q');
	const first = save();

	writeFileSync(join(from, 'map-core/shapes.js'), 'not saved in a commit');
	const one = sync(first, '--put', 'betanyc-count.js=static/betanyc-count.js');
	assert.equal(one.status, 0, one.stderr);
	assert.equal(readFileSync(join(core, 'shapes.js'), 'utf8'), readFileSync(join(CORE, 'shapes.js'), 'utf8'), 'the commit, not the folder');
	assert.equal(JSON.parse(readFileSync(join(core, 'CORE.json'), 'utf8')).commit, first);
	for (const no of ['sync_core.mjs', 'README.md', 'tests', 'packed.py', 'betanyc-count.js']) assert.ok(!existsSync(join(core, no)), no);
	assert.equal(check().status, 0, check().stdout);

	// a newer core: one file changed, one gone
	writeFileSync(join(from, 'map-core/shapes.js'), 'export const NEW = 1;\n');
	rmSync(join(from, 'map-core/report.js'));
	const second = save();

	const counter = join(site, 'static/betanyc-count.js'), good = readFileSync(counter);
	writeFileSync(counter, `${good}// mine\n`);
	assert.match(check().stdout, /betanyc-count\.js was changed by hand/);
	assert.equal(check().status, 1);
	const no = sync(second);
	assert.equal(no.status, 1);
	assert.match(no.stderr, /changed by hand/);
	assert.ok(existsSync(join(core, 'report.js')), 'nothing was touched');
	writeFileSync(counter, good);

	writeFileSync(join(core, 'extra.js'), '');
	assert.match(check().stdout, /extra\.js is not from the shared core/);
	rmSync(join(core, 'extra.js'));

	const two = sync(second);
	assert.equal(two.status, 0, two.stderr);
	assert.equal(readFileSync(join(core, 'shapes.js'), 'utf8'), 'export const NEW = 1;\n');
	assert.ok(existsSync(join(core, 'report.js')), 'a file that left the core is never deleted');
	assert.match(two.stdout, /report\.js is from an older copy/);
	assert.match(check().stdout, /report\.js is not from the shared core/);
	rmSync(join(core, 'report.js')); // for a person to do
	assert.ok(existsSync(counter), 'the counter stays where it was put');
	assert.equal(check().status, 0, check().stdout);

	rmSync(join(core, 'load.js'));
	assert.match(check().stdout, /load\.js is missing/);
	assert.equal(sync(second).status, 0, 'a lost file comes back');

	// a --put file goes outside the core folder and keeps its name, or nothing is copied
	const list = readFileSync(join(core, 'CORE.json'), 'utf8');
	for (const put of ['js/core/packed.py', 'js/core/load.js', 'js/core/deeper/packed.py', 'pipeline/data_pack.py']) {
		const r = sync(second, '--put', `packed.py=${put}`);
		assert.equal(r.status, 1, put);
		assert.match(r.stderr, /put it outside js\/core, and keep its name/);
	}
	assert.equal(readFileSync(join(core, 'CORE.json'), 'utf8'), list);
	assert.equal(check().status, 0, check().stdout);

	writeFileSync(join(site, 'packed.py'), 'something else');
	assert.match(sync(second, '--put', 'packed.py=packed.py').stderr, /there already and is different/);
	assert.equal(readFileSync(join(site, 'packed.py'), 'utf8'), 'something else');

	// a place it cannot write: nothing at all is copied, though the other files are fine
	writeFileSync(join(from, 'map-core/shapes.js'), 'export const NEW = 2;\n');
	const third = save();
	mkdirSync(join(dir, 'outside'));
	symlinkSync(join(dir, 'outside'), join(site, 'link'));
	mkdirSync(join(site, 'folder/packed.py'), { recursive: true });
	for (const [put, why] of [['../outside/packed.py', /is outside the other repo/], ['link/packed.py', /leads outside the other repo/], ['folder/packed.py', /is not a file/], ['packed.py/deeper/packed.py', /is not a folder/]]) {
		const r = sync(third, '--put', `packed.py=${put}`);
		assert.equal(r.status, 1, put);
		assert.match(r.stderr, why);
		assert.equal(readFileSync(join(core, 'shapes.js'), 'utf8'), 'export const NEW = 1;\n', put);
		assert.equal(readFileSync(join(core, 'CORE.json'), 'utf8'), list);
	}
	assert.deepEqual(readdirSync(join(dir, 'outside')), []);
	assert.match(sync(third, '--to', '../outside').stderr, /is outside the other repo/);

	// a new place for the counter: the old one stays, and it says so
	const moved = sync(third, '--put', 'betanyc-count.js=js/betanyc-count.js');
	assert.equal(moved.status, 0, moved.stderr);
	assert.match(moved.stdout, /static\/betanyc-count\.js is from an older copy/);
	assert.deepEqual(readFileSync(counter), good);
	assert.deepEqual(readFileSync(join(site, 'js/betanyc-count.js')), good);
	assert.equal(check().status, 0, check().stdout);
});
