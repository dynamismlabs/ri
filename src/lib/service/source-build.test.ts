import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { buildNode, buildPath, buildRelease, DivergedBranchesError, pinnedNodeVersion, releaseCommit, selectCommit, type Run } from './source-build';
import { portableNodeArchive } from '../../../desktop/portable-node.mjs';
import { writeRuntimeFixture } from './runtime-fixture';
import { latestRelease, storeDirectory } from './store';

let root: string;
let origin: string;
let checkout: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(cwd: string, file: string, content: string) {
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-q', '-m', `edit ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-source-build-test-'));
  vi.stubEnv('RI_ROOT', path.join(root, 'home'));
  vi.stubEnv('RI_INSTALL_ROOT', path.join(root, 'installed'));
  origin = path.join(root, 'origin.git');
  checkout = path.join(root, 'checkout');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, checkout], { stdio: 'ignore' });
  git(checkout, 'checkout', '-q', '-b', 'main');
  commit(checkout, 'package.json', JSON.stringify({ version: '0.3.0' }));
  git(checkout, 'push', '-q', 'origin', 'main');
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

it('builds whichever of main and origin/main contains the other', () => {
  const pushed = git(checkout, 'rev-parse', 'HEAD');
  expect(selectCommit(checkout)).toMatchObject({ commit: pushed, fetched: true });
  // Ahead: an unpushed commit on main.
  const local = commit(checkout, 'a.txt', 'local');
  expect(selectCommit(checkout)).toMatchObject({ commit: local, ref: 'main' });
  // Behind: someone pushed from elsewhere.
  git(checkout, 'push', '-q', 'origin', 'main');
  const other = path.join(root, 'other');
  execFileSync('git', ['clone', '-q', origin, other], { stdio: 'ignore' });
  const remote = commit(other, 'b.txt', 'remote');
  git(other, 'push', '-q', 'origin', 'main');
  expect(selectCommit(checkout)).toMatchObject({ commit: remote, ref: 'origin/main' });
});

it('refuses diverged branches instead of guessing', () => {
  const other = path.join(root, 'other');
  execFileSync('git', ['clone', '-q', origin, other], { stdio: 'ignore' });
  commit(other, 'b.txt', 'remote');
  git(other, 'push', '-q', 'origin', 'main');
  commit(checkout, 'a.txt', 'local');
  expect(() => selectCommit(checkout)).toThrow(DivergedBranchesError);
});

it('ignores uncommitted changes and leaves the checkout exactly as it was', async () => {
  const head = git(checkout, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(checkout, 'package.json'), JSON.stringify({ version: 'uncommitted' }));
  const before = git(checkout, 'status', '--porcelain');
  const seen: string[] = [];
  const paths: string[] = [];
  const run: Run = async (command, args, options) => {
    // Stand in for pnpm install and the packaging script.
    if (args.includes('install') || args.includes('desktop/package.mjs')) paths.push(options.env!.PATH);
    if (args.includes('desktop/package.mjs')) {
      seen.push(fs.readFileSync(path.join(options.cwd, 'package.json'), 'utf8'));
      const output = args[args.indexOf('--release-dir') + 1];
      writeRuntimeFixture(output, { version: '0.3.0', files: { 'server/ri-release.json': JSON.stringify({ commit: options.env!.RI_RELEASE_COMMIT }) } });
      return;
    }
    if (command === 'git') { execFileSync('git', args, { stdio: 'ignore' }); return; }
  };
  const steps: string[] = [];
  const result = await buildRelease({ checkout, commit: selectCommit(checkout).commit, run, free: () => 64 * 1024 ** 3, step: step => steps.push(step) });
  expect(seen).toEqual([JSON.stringify({ version: '0.3.0' })]);
  // Install and packaging run on this process's Node, not the first `node` on the caller's PATH.
  expect(paths).toHaveLength(2);
  for (const value of paths) expect(value.split(path.delimiter)[0]).toBe(path.dirname(process.execPath));
  expect(result).toMatchObject({ version: '0.3.0', commit: head });
  expect(latestRelease()).toBe(result.id);
  expect(releaseCommit(path.join(storeDirectory(), result.id, 'server'))).toBe(head);
  // Built in its own worktree, which is gone, and the checkout is untouched.
  expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  expect(git(checkout, 'status', '--porcelain')).toBe(before);
  expect(git(checkout, 'rev-parse', 'HEAD')).toBe(head);
  expect(fs.readdirSync(path.join(root, 'installed/builds')).sort()).toEqual([`${head.slice(0, 12)}.log`, 'downloads'].sort());
  expect(steps).toEqual([`Preparing ${head.slice(0, 12)}`, 'Installing dependencies', 'Building (a few minutes)', 'Adding it to this computer']);
});

it("leaves git working in a chat's worktree whose drive isn't connected", async () => {
  const drive = path.join(root, 'drive');
  const chat = path.join(drive, 'chat');
  git(checkout, 'worktree', 'add', '-q', '-b', 'chat', chat);
  fs.renameSync(drive, `${drive}-away`);
  const run: Run = async (command, args) => {
    if (args.includes('desktop/package.mjs')) throw new Error('next build failed');
    if (command === 'git') execFileSync('git', args, { stdio: 'ignore' });
  };
  // A crashed build left its folder behind, with git's record of it.
  const { commit } = selectCommit(checkout);
  const left = path.join(root, 'installed/builds', commit.slice(0, 12));
  git(checkout, 'worktree', 'add', '-q', '--detach', left, commit);
  await expect(buildRelease({ checkout, commit, run, free: () => 64 * 1024 ** 3 })).rejects.toThrow('next build failed');
  fs.renameSync(`${drive}-away`, drive);
  expect(git(chat, 'branch', '--show-current')).toBe('chat');
  // Its own is gone, as ever.
  expect(git(checkout, 'worktree', 'list')).not.toContain(commit.slice(0, 12) + ' ');
  expect(fs.existsSync(left)).toBe(false);
});

it('cleans up a failed build and keeps nothing half-staged', async () => {
  const run: Run = async (command, args) => {
    if (args.includes('desktop/package.mjs')) {
      fs.mkdirSync(path.join(root, 'installed/builds/.package-stage-left'), { recursive: true });
      throw new Error('next build failed');
    }
    if (command === 'git') execFileSync('git', args, { stdio: 'ignore' });
  };
  await expect(buildRelease({ checkout, commit: selectCommit(checkout).commit, run, free: () => 64 * 1024 ** 3 })).rejects.toThrow(/^The build failed at "Building \(a few minutes\)": next build failed\. The log: .+\.log$/);
  expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  expect(latestRelease()).toBeNull();
  expect(fs.existsSync(path.join(root, 'installed/builds/.package-stage-left'))).toBe(false);
});

it("refuses to start a build without 8 GiB free, before touching the checkout", async () => {
  const run: Run = async () => { throw new Error('nothing should run'); };
  await expect(buildRelease({ checkout, commit: selectCommit(checkout).commit, run, free: () => 7.2 * 1024 ** 3 }))
    .rejects.toThrow('A build needs 8 GiB free and 7.2 GiB is.');
  expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
});

it("puts Ri's own Node ahead of the caller's PATH", () => {
  expect(buildPath('/ri/node/bin/node', '/Applications/ChatGPT.app/Contents/Resources:/usr/bin'))
    .toBe(['/ri/node/bin', '/Applications/ChatGPT.app/Contents/Resources:/usr/bin'].join(path.delimiter));
  expect(buildPath('/ri/node/bin/node', '')).toBe('/ri/node/bin');
});

/** A stand-in for nodejs.org: an archive shaped like the official one, whose node prints its version. */
function nodeRelease(version: string) {
  const archive = portableNodeArchive(version);
  const folder = archive.replace(/\.tar\.gz$/, '');
  const source = fs.mkdtempSync(path.join(root, 'node-source-'));
  fs.mkdirSync(path.join(source, folder, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(source, folder, 'bin/node'), `#!/bin/sh\necho v${version}\n`, { mode: 0o755 });
  const file = path.join(source, archive);
  execFileSync('/usr/bin/tar', ['-czf', file, '-C', source, folder]);
  const bytes = fs.readFileSync(file);
  const base = `https://nodejs.org/dist/v${version}/`;
  const files: Record<string, BodyInit> = {
    [`${base}SHASUMS256.txt`]: `${'0'.repeat(64)}  node-v${version}-other.tar.gz\n${createHash('sha256').update(bytes).digest('hex')}  ${archive}\n`,
    [`${base}${archive}`]: new Uint8Array(bytes),
  };
  const calls: string[] = [];
  const fetch = (async (url: string | URL | Request) => {
    calls.push(String(url));
    const body = files[String(url)];
    return body === undefined ? new Response('not found', { status: 404 }) : new Response(body);
  }) as typeof globalThis.fetch;
  return { archive, folder, bytes, files, calls, fetch, base };
}

it('reads the exact Node version a commit pins', () => {
  const worktree = fs.mkdtempSync(path.join(root, 'pin-'));
  expect(pinnedNodeVersion(worktree)).toBeNull();
  for (const [content, pinned] of [['26.5.0\n', '26.5.0'], ['v26.5.0', '26.5.0'], ['lts/*', null], ['26', null], ['', null]] as const) {
    fs.writeFileSync(path.join(worktree, '.nvmrc'), content);
    expect(pinnedNodeVersion(worktree)).toBe(pinned);
  }
});

it('builds on the Node running the command when it is the pinned one, or the commit pins none', async () => {
  const worktree = fs.mkdtempSync(path.join(root, 'pin-'));
  const cache = path.join(root, 'cache');
  const fetch = (async () => { throw new Error('nothing should download'); }) as typeof globalThis.fetch;
  expect(await buildNode(worktree, cache, { execPath: '/ri/node/bin/node', current: '26.5.0', fetch })).toBe('/ri/node/bin/node');
  fs.writeFileSync(path.join(worktree, '.nvmrc'), '26.5.0\n');
  expect(await buildNode(worktree, cache, { execPath: '/ri/node/bin/node', current: '26.5.0', fetch })).toBe('/ri/node/bin/node');
  expect(fs.existsSync(cache)).toBe(false);
});

it.skipIf(process.platform === 'win32')("gets the pinned Node once when the command runs on another, checked against nodejs.org's checksums", async () => {
  const worktree = fs.mkdtempSync(path.join(root, 'pin-'));
  fs.writeFileSync(path.join(worktree, '.nvmrc'), '99.0.0\n');
  const cache = path.join(root, 'cache');
  // An older pin's Node, which the cache no longer needs.
  fs.mkdirSync(path.join(cache, portableNodeArchive('98.0.0').replace(/\.tar\.gz$/, '')), { recursive: true });
  fs.writeFileSync(path.join(cache, portableNodeArchive('98.0.0')), 'old');
  const release = nodeRelease('99.0.0');
  const fetching: string[] = [];
  const node = await buildNode(worktree, cache, { execPath: '/shell/node', current: '24.2.0', fetch: release.fetch, fetching: version => fetching.push(version) });
  expect(node).toBe(path.join(cache, release.folder, 'bin/node'));
  expect(execFileSync(node, { encoding: 'utf8' }).trim()).toBe('v99.0.0');
  expect(fetching).toEqual(['99.0.0']);
  expect(release.calls).toEqual([`${release.base}SHASUMS256.txt`, `${release.base}${release.archive}`]);
  // The archive stays for packaging, which ships the same one. Nothing half-made, and no older Node.
  expect(fs.readdirSync(cache).sort()).toEqual([release.archive, release.folder].sort());
  // The next build uses it without asking nodejs.org.
  expect(await buildNode(worktree, cache, { execPath: '/shell/node', current: '24.2.0', fetch: release.fetch, fetching: version => fetching.push(version) })).toBe(node);
  expect(release.calls).toHaveLength(2);
  expect(fetching).toHaveLength(1);
});

it.skipIf(process.platform === 'win32')('downloads a cached archive again when it fails the checksum, and refuses a download that does', async () => {
  const worktree = fs.mkdtempSync(path.join(root, 'pin-'));
  fs.writeFileSync(path.join(worktree, '.nvmrc'), '99.0.0\n');
  const cache = path.join(root, 'cache');
  const release = nodeRelease('99.0.0');
  // An interrupted download from before downloads were written whole.
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(cache, release.archive), release.bytes.subarray(0, 100));
  expect(await buildNode(worktree, cache, { current: '24.2.0', fetch: release.fetch })).toBe(path.join(cache, release.folder, 'bin/node'));
  expect(fs.readFileSync(path.join(cache, release.archive)).equals(release.bytes)).toBe(true);

  const tampered = nodeRelease('99.0.1');
  fs.writeFileSync(path.join(worktree, '.nvmrc'), '99.0.1\n');
  tampered.files[`${tampered.base}${tampered.archive}`] = new Uint8Array(Buffer.from('not node'));
  await expect(buildNode(worktree, cache, { current: '24.2.0', fetch: tampered.fetch })).rejects.toThrow("The Node 99.0.1 download doesn't match its published checksum");
  // The working Node stays, and the bad download leaves nothing behind.
  expect(fs.readdirSync(cache).sort()).toEqual([release.archive, release.folder].sort());
});

it.skipIf(process.platform === 'win32')("builds a commit on the Node it pins, whatever Node runs the command", async () => {
  commit(checkout, '.nvmrc', '99.0.0\n');
  const release = nodeRelease('99.0.0');
  const calls: Array<{ args: string[]; path: string }> = [];
  const run: Run = async (command, args, options) => {
    if (args.includes('install') || args.includes('desktop/package.mjs')) calls.push({ args, path: options.env!.PATH });
    if (args.includes('desktop/package.mjs')) {
      writeRuntimeFixture(args[args.indexOf('--release-dir') + 1], { version: '0.3.0' });
      return;
    }
    if (command === 'git') execFileSync('git', args, { stdio: 'ignore' });
  };
  const steps: string[] = [];
  await buildRelease({
    checkout, commit: selectCommit(checkout).commit, run, free: () => 64 * 1024 ** 3, step: step => steps.push(step),
    node: (worktree, cache, options) => buildNode(worktree, cache, { ...options, current: '24.2.0', fetch: release.fetch }),
  });
  // The installation resolves its folder (macOS's temp folder is a link into /private).
  const downloads = path.join(fs.realpathSync(path.join(root, 'installed')), 'builds/downloads');
  const node = path.join(downloads, release.folder, 'bin/node');
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call.path.split(path.delimiter)[0]).toBe(path.dirname(node));
  // Packaging itself runs on it, so its Node check passes and native modules match what ships.
  expect(calls[1].args.slice(calls[1].args.indexOf('desktop/package.mjs') - 1)[0]).toBe(node);
  expect(steps.slice(0, 3)).toEqual([expect.stringMatching(/^Preparing /), 'Getting Node 99.0.0', 'Installing dependencies']);
  expect(fs.readdirSync(downloads).sort()).toEqual([release.archive, release.folder].sort());
});
