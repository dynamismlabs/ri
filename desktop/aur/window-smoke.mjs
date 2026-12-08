/**
 * Opens the installed ri-bin app the way a person would: as an ordinary user, through
 * the ri-desktop command, with Chromium's sandbox on, in a fresh home. It waits for the
 * first window to draw text and saves a screenshot. Runs under xvfb in
 * .github/workflows/aur.yml after pacman installs the package.
 *
 *   PLAYWRIGHT_DIR=<folder with node_modules/playwright-core> node window-smoke.mjs <screenshot.png>
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const [screenshot] = process.argv.slice(2);
if (!screenshot || !process.env.PLAYWRIGHT_DIR) throw new Error('Usage: PLAYWRIGHT_DIR=<folder> node window-smoke.mjs <screenshot.png>');
const { _electron } = createRequire(path.join(process.env.PLAYWRIGHT_DIR, 'index.js'))('playwright-core');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-arch-home-'));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state') };
for (const key of Object.keys(env)) if (/^(RI_|ELECTRON_)/.test(key)) delete env[key];

const deadline = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${ms / 1000}s`)), ms))]);

const app = await _electron.launch({ executablePath: '/usr/bin/ri-desktop', chromiumSandbox: true, env, timeout: 120_000 });
app.process().stderr?.on('data', chunk => process.stderr.write(chunk));
try {
  const page = await app.firstWindow({ timeout: 120_000 });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => (document.body?.innerText ?? '').trim().length > 0, null, { timeout: 120_000 });
  // Let the first screen settle before the picture.
  await page.waitForTimeout(2_000);
  const text = (await page.innerText('body')).replace(/\s+/g, ' ').trim().slice(0, 160);
  console.info(`The window opened at ${page.url()}, showing: ${text}`);
  await page.screenshot({ path: screenshot });
} finally {
  await deadline(app.close(), 30_000, 'Closing the app').catch(error => { console.warn(error.message); app.process().kill('SIGKILL'); });
}
