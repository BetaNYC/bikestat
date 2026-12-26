import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	// Let tailnet machine names (office-mac.taila9615a.ts.net) reach the dev and preview servers.
	server: { allowedHosts: ['.ts.net'], fs: { allow: ['..'] } }, // the shared core is one folder up (map-core)
	preview: { allowedHosts: ['.ts.net'] },
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// an accessibility warning from Svelte (a click on something the keyboard cannot reach) stops the build
			onwarn(w, warn) { if (w.code.startsWith('a11y')) throw new Error(`${w.code}: ${w.message} (${w.filename})`); warn(w); },
			adapter: adapter(),
			// app.html names data/meta.json. A build with no data, as in the first pull request check, still works
			// (deploy.yml checks that the data is there); any other missing file stops the build.
			prerender: { handleHttpError: ({ path, message }) => { if (!path.endsWith('/data/meta.json')) throw new Error(message); console.warn(message); } },
			// The site is served from the root of bikestat.beta.nyc, so BASE_PATH is unset (''). Set it only to serve from a subpath.
			paths: { base: process.env.BASE_PATH ?? '' }
		})
	]
});
