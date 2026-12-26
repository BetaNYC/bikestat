// What did not load. Each kind of file has at most one problem: the words, and what "Try again" does.

/** @param {() => void} fixed called when a problem that was shown is gone, with its button */
export function problemList(fixed) {
	let all = $state.raw(/** @type {Record<string, { text: string, again: () => any }>} */ ({}));
	return {
		get list() { return Object.entries(all); },
		/** @param {string} kind @param {string} what "The data" @param {any} e @param {() => any} again */
		add(kind, what, e, again) { all = { ...all, [kind]: { text: `${what} could not load (${e?.status ? `HTTP ${e.status}` : 'no answer'}).`, again } }; },
		/** It works now. @param {string} kind */
		clear(kind) {
			if (!all[kind]) return;
			const { [kind]: _, ...rest } = all;
			all = rest;
			fixed();
		}
	};
}
