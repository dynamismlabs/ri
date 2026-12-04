/**
 * The official portable Node, as nodejs.org publishes it. Packaging ships it
 * inside every release (desktop/package.mjs), and `ri update --from` builds
 * on it when the commit pins a Node other than the one running the command
 * (src/lib/service/source-build.ts), so both get the same verified files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

/** The archive's name on nodejs.org, which is also its folder name without the extension.
 * @param {string} version
 * @param {NodeJS.Platform} [platform]
 * @param {string} [arch]
 */
export function portableNodeArchive(version, platform = process.platform, arch = process.arch) {
  return `node-v${version}-${platform === 'win32' ? 'win' : platform}-${arch}.${platform === 'win32' ? 'zip' : 'tar.gz'}`;
}

/** The Node binary inside an extracted archive.
 * @param {string} folder
 * @param {NodeJS.Platform} [platform]
 */
export function portableNodeBinary(folder, platform = process.platform) {
  return path.join(/* turbopackIgnore: true */ folder, platform === 'win32' ? 'node.exe' : 'bin/node');
}

/** @param {string} file */
function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(/* turbopackIgnore: true */ file)).digest('hex');
}

/**
 * The archive for this version, downloaded into `cache` once and checked
 * against nodejs.org's published checksums every time. A cached copy that
 * fails the check is downloaded again, and a download is written whole or not
 * at all, so an interrupted one never leaves a file that fails every build after.
 * @param {{ version: string, cache: string, platform?: NodeJS.Platform, arch?: string, fetch?: typeof globalThis.fetch }} options
 * @returns {Promise<string>} the archive's path
 */
export async function fetchPortableNode({ version, cache, platform = process.platform, arch = process.arch, fetch = globalThis.fetch }) {
  const archive = portableNodeArchive(version, platform, arch);
  const base = `https://nodejs.org/dist/v${version}/`;
  const response = await fetch(`${base}SHASUMS256.txt`);
  if (!response.ok) throw new Error(`Could not download the checksums for Node ${version}`);
  const expected = (await response.text()).split('\n').map((line) => line.trim().split(/\s+/)).find(([, name]) => name === archive)?.[0];
  if (!expected) throw new Error(`nodejs.org lists no ${archive}`);
  fs.mkdirSync(/* turbopackIgnore: true */ cache, { recursive: true });
  const file = path.join(/* turbopackIgnore: true */ cache, archive);
  if (fs.existsSync(/* turbopackIgnore: true */ file) && sha256(file) === expected) return file;
  const download = await fetch(`${base}${archive}`);
  if (!download.ok) throw new Error(`Could not download Node ${version}`);
  const partial = `${file}.${process.pid}.part`;
  try {
    fs.writeFileSync(/* turbopackIgnore: true */ partial, Buffer.from(await download.arrayBuffer()));
    if (sha256(partial) !== expected) throw new Error(`The Node ${version} download doesn't match its published checksum`);
    fs.renameSync(/* turbopackIgnore: true */ partial, file);
  } finally {
    fs.rmSync(/* turbopackIgnore: true */ partial, { force: true });
  }
  return file;
}

/**
 * Extract an archive's contents straight into `folder`, which must not exist yet.
 * Git Bash also puts a tar.exe on PATH. Its remote-archive syntax treats a
 * Windows drive letter as a host, so Windows uses its own ZIP-capable tar.
 * @param {string} archive
 * @param {string} folder
 * @param {NodeJS.Platform} [platform]
 */
export function extractPortableNode(archive, folder, platform = process.platform) {
  const tar = platform === 'win32' ? path.join(/* turbopackIgnore: true */ process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe') : '/usr/bin/tar';
  fs.mkdirSync(/* turbopackIgnore: true */ folder);
  const result = spawnSync(tar, ['-xf', archive, '--strip-components=1', '-C', folder], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not extract ${path.basename(archive)}: ${result.stderr.trim() || `tar exited with ${result.status}`}`);
}
