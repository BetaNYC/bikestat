// Browser tests for accessibility (#22), against the built site in build/. The data must be in
// static/data first (README, "Run it"): run `npm run build`, then `npm run test:a11y`.
// From SLAM's site/playwright.config.js.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT ?? 4173);

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	expect: { timeout: 10_000 }, // a busy computer draws slowly
	reporter: process.env.CI ? [['list'], ['github']] : 'list',
	use: { baseURL: `http://127.0.0.1:${PORT}`, screenshot: 'only-on-failure' },
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
		{ name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
		// an upright tablet gets the desktop layout with a map as narrow as a phone's
		{ name: 'tablet', grep: /map credit/, use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } } },
		// the other two browser engines: ALL_BROWSERS=1 npm run test:a11y (npx playwright install firefox webkit)
		...(process.env.ALL_BROWSERS ? [
			{ name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
			{ name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } }
		] : [])
	],
	webServer: {
		command: `npm run preview -- --host 127.0.0.1 --port ${PORT} --strictPort`,
		url: `http://127.0.0.1:${PORT}/`,
		reuseExistingServer: false // a server left running serves the build it started with
	}
});
