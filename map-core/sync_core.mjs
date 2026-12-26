// Copy the shared core into another repo, at a commit you name, with a checksum for every file.
//
//   node map-core/sync_core.mjs <commit> <other repo> --to site/src/lib/core \
//     [--put betanyc-count.js=site/static/betanyc-count.js] [--put packed.py=pipeline/packed.py]
//
// It reads the files from the commit, not from this folder, so unsaved work never gets out. Next time, only the
// commit, the repo and --to are needed: the --put files go where they went before.
// It stops, and changes nothing, if a file it would replace was changed by hand, or if it cannot write one of them.
// It never deletes a file, and never commits.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LIST, checkCore, sha256 } from './check_core.mjs';

/** Files that are not page modules: copied only when --put says where. */
const ON_REQUEST = ['betanyc-count.js', 'packed.py'];
const stop = (/** @type {string} */ words) => { console.error(words); process.exit(1); };

const { values, positionals } = parseArgs({ allowPositionals: true, options: { to: { type: 'string' }, put: { type: 'string', multiple: true, default: [] } } });
const [ask, repo] = positionals;
if (!ask || !repo || !values.to) stop('How: node map-core/sync_core.mjs <commit> <other repo> --to <folder in it> [--put <file>=<path in it>]');

const here = dirname(fileURLToPath(import.meta.url));
const git = (/** @type {string[]} */ ...a) => execFileSync('git', ['-C', here, ...a], { maxBuffer: 1e8 });
const commit = git('rev-parse', '--verify', `${ask}^{commit}`).toString().trim();
const root = resolve(repo), to = resolve(root, values.to);
if (!existsSync(root)) stop(`${root} is not there.`);

/** Why a file cannot go here, or ''. Links are followed: they may lead out of the repo. @param {string} at */
function whyNot(at) {
	const out = (/** @type {string} */ base, /** @type {string} */ path) => { const r = relative(base, path); return r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r); };
	if (out(root, at)) return 'is outside the other repo';
	let there = at; // the file, or the nearest folder that is there already
	const isThere = (/** @type {string} */ path) => { try { return !!lstatSync(path); } catch { return false; } };
	while (!isThere(there)) there = dirname(there);
	try {
		if (out(realpathSync(root), realpathSync(there))) return 'leads outside the other repo';
		const kind = statSync(there);
		if (there === at ? !kind.isFile() : !kind.isDirectory()) return there === at ? 'is not a file' : `cannot be made: ${there} is not a folder`;
		accessSync(there, constants.W_OK);
		return '';
	} catch (e) {
		return `cannot be written (${/** @type {any} */ (e).code})`;
	}
}
const listAt = whyNot(join(to, LIST));
if (listAt) stop(`${join(to, LIST)} ${listAt}. Nothing was copied.`);

/** @type {Record<string, string>} */
const before = existsSync(join(to, LIST)) ? JSON.parse(readFileSync(join(to, LIST), 'utf8')).files : {};
const changed = existsSync(join(to, LIST)) ? checkCore(to).filter((w) => !w.endsWith('is missing')) : [];
if (changed.length) stop(`${changed.join('\n')}\nNothing was copied. Move that change into map-core/ first, or undo it.`);

// Names in the list are paths from the core folder, always with /.
const put = Object.fromEntries(Object.keys(before).filter((n) => n.startsWith('../')).map((n) => [posix.basename(n), n]));
for (const p of values.put) {
	const [file, path] = p.split('=');
	if (!ON_REQUEST.includes(file) || !path) stop(`--put ${p}: use one of ${ON_REQUEST.join(', ')}, then = and a path in the other repo.`);
	const name = relative(to, resolve(root, path)).split(sep).join('/');
	if (!name.startsWith('../') || posix.basename(name) !== file) stop(`--put ${p}: put it outside ${values.to}, and keep its name.`);
	put[file] = name;
}

const names = git('ls-tree', '--full-tree', '--name-only', `${commit}:./`).toString().trim().split('\n').filter((n) => (/\.js$/.test(n) && !ON_REQUEST.includes(n)) || n === 'check_core.mjs');
if (!names.includes('check_core.mjs')) stop(`There is no shared core at ${commit}.`);
const copy = [...names.map((n) => [n, n]), ...Object.entries(put)].map(([from, name]) => ({ name, data: git('show', `${commit}:./${from}`) }));
for (const { name, data } of copy) {
	const at = join(to, name), why = whyNot(at);
	if (why) stop(`${at} ${why}. Nothing was copied.`);
	if (!(name in before) && existsSync(at) && sha256(readFileSync(at)) !== sha256(data)) stop(`${at} is there already and is different. Nothing was copied. Look at it first.`);
}
for (const { name, data } of copy) {
	mkdirSync(dirname(join(to, name)), { recursive: true });
	writeFileSync(join(to, name), data);
}
const files = Object.fromEntries(copy.map(({ name, data }) => [name, sha256(data)]));
writeFileSync(join(to, LIST), `${JSON.stringify({ note: 'Written by sync_core. Do not change these files here: change map-core/ in the source repo and copy again.', from: 'https://github.com/BetaNYC/bikestat/tree/main/map-core', license: 'MIT, (c) BetaNYC', commit, files }, null, '\t')}\n`);
console.log(`Copied ${copy.length} files from ${commit.slice(0, 10)} to ${to}`);
for (const name of Object.keys(before)) if (!(name in files) && existsSync(join(to, name))) console.log(`${join(to, name)} is from an older copy and is not kept up to date any more. Delete it if nothing uses it.`);
