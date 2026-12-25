// Sends "Report a data problem" to BetaNYC's data-issue intake on www.beta.nyc. The form and its words belong to each site.
// The server refuses any field it does not know, so change the fields here only together with the server.
// Privacy: `pageUrl` must not hold a street address or a person's location. Each site cleans it first.

export const REPORT_URL = 'https://www.beta.nyc/wp-json/betanyc-data/v1/report';
/** The most characters the server takes. */
export const LIMITS = { description: 2000, record: 300, name: 100, email: 200, page_url: 500 };

/** Characters as the server counts them. @param {string} text */
export const charCount = (text) => Math.max([...text.trim()].length, [...text.normalize('NFKC').trim()].length);

/**
 * What to send. Fields that are empty are left out. It throws a RangeError, naming the field, when a needed one is
 * missing or one is too long, so check the form with charCount and LIMITS first.
 * @param {{tool: string, pageUrl: string, description: string, record?: string, name?: string, email?: string, website?: string, creditOk?: boolean}} r
 * tool: the site's name at the intake. website: the hidden field that only robots fill in.
 */
export function reportBody({ tool, pageUrl, description, record = '', name = '', email = '', website = '', creditOk }) {
	for (const [field, text] of Object.entries({ description, record, name, email, page_url: pageUrl })) {
		const n = charCount(text);
		if (n > LIMITS[/** @type {keyof typeof LIMITS} */ (field)] || (!n && (field === 'description' || field === 'page_url'))) throw new RangeError(field);
	}
	const contact = { ...(name.trim() && { name: name.trim() }), ...(email.trim() && { email: email.trim() }) };
	return {
		schema: 'betanyc-data-issue/1',
		tool,
		kind: 'problem-report',
		page_url: pageUrl,
		description: description.trim(),
		website,
		...(record.trim() && { record: record.trim() }),
		...(Object.keys(contact).length && { contact }),
		...(creditOk !== undefined && { credit_ok: creditOk })
	};
}

/**
 * Send it once. Never throws. 'sent' also when the server quietly drops a robot's report, so do not promise that
 * someone read it. 'busy': too many reports for now; retryAfter is the wait in seconds, or null.
 * @param {ReturnType<typeof reportBody>} body @param {{fetch?: typeof fetch, timeoutMs?: number}} [o]
 * @returns {Promise<{kind: 'sent' | 'busy' | 'failed', retryAfter: number | null}>}
 */
export async function sendReport(body, { fetch: send = globalThis.fetch, timeoutMs = 20_000 } = {}) {
	try {
		const res = await send(REPORT_URL, {
			method: 'POST',
			mode: 'cors',
			credentials: 'omit',
			cache: 'no-store',
			referrerPolicy: 'strict-origin', // the site's name only. 'no-referrer' can hide the Origin the server checks.
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs)
		});
		const wait = res.headers.get('Retry-After');
		return { kind: res.status === 201 ? 'sent' : res.status === 429 ? 'busy' : 'failed', retryAfter: wait && /^\s*\d+\s*$/.test(wait) ? Number(wait) : null };
	} catch {
		return { kind: 'failed', retryAfter: null };
	}
}
