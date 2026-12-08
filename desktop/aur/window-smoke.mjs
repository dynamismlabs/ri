/**
 * Opens the installed ri-bin app the way a person would: as an ordinary user, through
 * the ri-desktop command, with Chromium's sandbox on, in a fresh home. It waits until the
 * window shows text and saves a picture of it. Runs under xvfb in
 * .github/workflows/aur.yml after pacman installs the package.
 *
 * The window is made of views (desktop/acceptance-surfaces.ts): the viewer stays empty
 * until a Home runs, and a fresh install shows its first screen in a local view. So this
 * looks at every page the app has, not only the first.
 *
 *   PLAYWRIGHT_DIR=<folder with node_modules/playwright-core> node window-smoke.mjs <shots folder>
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const [shots] = process.argv.slice(2);
if (!shots || !process.env.PLAYWRIGHT_DIR) throw new Error('Usage: PLAYWRIGHT_DIR=<folder> node window-smoke.mjs <shots folder>');
const { _electron } = createRequire(path.join(process.env.PLAYWRIGHT_DIR, 'index.js'))('playwright-core');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-arch-home-'));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state') };
for (const key of Object.keys(env)) if (/^(RI_|ELECTRON_)/.test(key)) delete env[key];

const deadline = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${ms / 1000}s`)), ms))]);
const textOf = page => page.evaluate(() => (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim()).catch(() => '');

const app = await _electron.launch({ executablePath: '/usr/bin/ri-desktop', chromiumSandbox: true, env, timeout: 120_000 });
app.process().stderr?.on('data', chunk => process.stderr.write(chunk));
try {
  await app.firstWindow({ timeout: 120_000 });
  const started = Date.now();
  let shown;
  while (!shown && Date.now() - started < 240_000) {
    for (const page of app.windows()) {
      const text = await textOf(page);
      if (text) { shown = { page, text }; break; }
    }
    if (!shown) await new Promise(resolve => setTimeout(resolve, 2_000));
  }
  if (!shown) {
    const pages = app.windows();
    console.error(`No page showed text in 240s. Pages: ${pages.map(page => page.url()).join(', ')}`);
    await Promise.all(pages.map((page, i) => page.screenshot({ path: path.join(shots, `page-${i}.png`) }).catch(() => {})));
    throw new Error('The window never showed text');
  }
  // Let the first screen settle before the picture.
  await new Promise(resolve => setTimeout(resolve, 2_000));
  const where = shown.page.url().startsWith('data:') ? 'a local view' : shown.page.url();
  console.info(`The window opened, in ${where}, showing: ${shown.text.slice(0, 200)}`);
  await shown.page.screenshot({ path: path.join(shots, 'ri-on-arch.png') });
} finally {
  await deadline(app.close(), 30_000, 'Closing the app').catch(error => { console.warn(error.message); app.process().kill('SIGKILL'); });
}
