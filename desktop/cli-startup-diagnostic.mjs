import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';

const run = promisify(execFile);
const runtime = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3]);
fs.mkdirSync(output, { recursive: true });
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-cli-startup-'));
const env = { ...process.env, RI_ROOT: path.join(temporary, 'home'),
  RI_CONFIG_DIR: path.join(temporary, 'config'), RI_WORK_DIR: path.join(temporary, 'work'),
  RI_DB_PATH: path.join(temporary, 'database.sqlite'), RI_INSTALL_ROOT: path.join(temporary, 'installed'),
  RI_RUNTIME_REPO: path.join(runtime, 'server'), RI_DESKTOP_REPO: path.join(runtime, 'server'),
  RI_DESKTOP: '1', RI_DESKTOP_MODE: 'production', NODE_ENV: 'production', NEXT_DIST_DIR: '.next-desktop',
  RI_SEARCH_MODEL_DOWNLOAD: 'off' };
delete env.NODE_OPTIONS;
delete env.ELECTRON_RUN_AS_NODE;
const results = [];
for (const [name, args] of [
  ['node-version', ['--version']],
  ['cold-cli-version', ['--cpu-prof', '--cpu-prof-dir=' + output, path.join(runtime, 'server/dist/cli/index.mjs'), '--version']],
  ['warm-cli-version', [path.join(runtime, 'server/dist/cli/index.mjs'), '--version']],
  ['service-status', [path.join(runtime, 'server/dist/cli/index.mjs'), 'service', 'status']],
]) {
  console.info('Starting ' + name);
  const started = performance.now();
  let result;
  try {
    result = { name, ...(await run(path.join(runtime, 'node/bin/node'), args, { cwd: path.join(runtime, 'server'), env, timeout: 120000, maxBuffer: 1024 * 1024 })), passed: true };
  } catch (error) {
    result = { name, passed: false, code: error.code, signal: error.signal, stdout: error.stdout, stderr: error.stderr, error: error.message };
  }
  result.elapsedMs = Math.round(performance.now() - started);
  results.push(result);
  console.info(JSON.stringify(result));
  fs.writeFileSync(path.join(output, 'cli-startup.json'), JSON.stringify({ platform: process.platform, arch: process.arch, results }, null, 2));
}
