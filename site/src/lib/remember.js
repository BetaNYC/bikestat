// Small choices kept on this device: which boxes are open. Storage can be blocked: then nothing is remembered.
/** @param {'legend' | 'filters' | 'tips'} box @returns {boolean | null} null when never chosen */
export function wasOpen(box) {
	try {
		const v = localStorage.getItem(`bikestat.${box}`);
		return v === 'open' ? true : v === 'closed' ? false : null;
	} catch { return null; }
}
/** @param {'legend' | 'filters' | 'tips'} box @param {boolean} open */
export function rememberOpen(box, open) {
	try { localStorage.setItem(`bikestat.${box}`, open ? 'open' : 'closed'); } catch { /* not remembered */ }
}
/** Forget all of them. */
export function forgetOpen() {
	try { for (const box of ['legend', 'filters', 'tips']) localStorage.removeItem(`bikestat.${box}`); } catch { /* nothing was remembered */ }
}

/** Move focus to what a selector finds, once the page has changed. @param {Promise<void>} changed tick() @param {string} sel */
export const focusOn = (changed, sel) => changed.then(() => /** @type {HTMLElement | null} */ (document.querySelector(sel))?.focus());
