// What did not load. Each kind of file has at most one problem: the words, and what "Try again" does.
import { isOld, isOther } from './data/files.js';

/** @param {() => void} fixed called when a problem that was shown is gone, with its button
 * @param {() => any} reopen open the page again, with the new data */
export function problemList(fixed, reopen) {
	let all = $state.raw(/** @type {Record<string, { text: string, again: () => any, button?: string, busy?: boolean }>} */ ({}));
	/** Do it once, however often the button is pressed. @param {string} kind @param {() => any} again */
	const once = (kind, again) => async () => {
		const mine = all[kind];
		if (mine.busy) return;
		const busy = { ...mine, busy: true };
		all = { ...all, [kind]: busy };
		try { await again(); } finally { if (all[kind]?.again === mine.again) all = { ...all, [kind]: { ...all[kind], busy: false } }; }
	};
	return {
		get list() { return Object.entries(all); },
		/** @param {string} kind @param {string} what "The data" @param {any} e @param {() => any} again */
		add(kind, what, e, again) {
			// from another build than the page's notes: nothing else that loads now would fit either
			if (all.old || isOld(e)) all = { old: { text: 'The data was updated after you opened this page.', again: once('old', reopen), button: 'Show the new data' } };
			else {
				const text = isOther(e) ? `${what} did not load right: the file is damaged.` : `${what} could not load (${e?.status ? `HTTP ${e.status}` : 'no answer'}).`;
				all = { ...all, [kind]: { text, again: once(kind, again) } };
			}
		},
		/** It works now. @param {string} kind */
		clear(kind) {
			if (!all[kind]) return;
			const { [kind]: _, ...rest } = all;
			all = rest;
			fixed();
		}
	};
}
