import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getRuntimeBaseDir } from '@/lib/service/paths';
import { appNode, appToolchain, findComputerGit, gitHelp, kitCommandName, kitCommandPath, planLaunchers, toolchainPath } from './toolchain';

vi.setConfig({ testTimeout: 60_000 });

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ri-toolchain-'));
function fakeTool(dir: string, name: string, mode = 0o755) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), '#!/bin/sh\necho fake\n', { mode });
  return path.join(dir, name);
}

describe('what Ri carries for apps', () => {
  it('carries a pinned kit, run by the command its package names, and the pnpm that kit writes into every app', () => {
    const tools = appToolchain();
    expect(tools.kit).not.toBeNull();
    const pinned = JSON.parse(fs.readFileSync(path.resolve('packages/app-toolchain/kit/source.json'), 'utf8'));
    expect(tools.kit).toMatchObject({ version: pinned.version, commit: pinned.commit });
    // The packed kit ships too, for the kit's upgrade --core.
    expect(tools.kit!.tarball).toMatch(new RegExp(`kit-${pinned.version}-${pinned.commit.slice(0, 12)}\\.tgz$`));
    expect(fs.existsSync(tools.kit!.tarball!)).toBe(true);
    const kitRoot = path.join(path.dirname(tools.kit!.bin), '..');
    const kitManifest = JSON.parse(fs.readFileSync(path.join(kitRoot, 'package.json'), 'utf8'));
    const toolchainManifest = JSON.parse(fs.readFileSync('packages/app-toolchain/package.json', 'utf8'));
    // Deploy looks up local tarballs by the name declared inside the archive.
    expect(toolchainManifest.dependencies[kitManifest.name]).toBe(`file:kit/${path.basename(tools.kit!.tarball!)}`);
    // The kit's create writes this pnpm into each app's packageManager. Carrying the same one means
    // pnpm never fetches another version, so it works without the internet once installed.
    const cli = fs.readFileSync(path.join(kitRoot, 'dist', 'cli.js'), 'utf8');
    const appPnpm = /packageManager\s*=\s*["']pnpm@([^"']+)["']/.exec(cli)?.[1];
    expect(appPnpm).toBe(pinned.pnpm);
    expect(tools.pnpm?.version).toBe(appPnpm);
  });

  it('runs the carried pnpm and the carried kit with Ri\'s own Node', () => {
    const tools = appToolchain();
    expect(tools.node).toBe(path.join(getRuntimeBaseDir(), 'app-node', `${process.version}-${process.platform}-${process.arch}`, 'bin', 'node'));
    expect(execFileSync(tools.node, ['-p', 'process.version'], { encoding: 'utf8' }).trim()).toBe(process.version);
    const env = { ...process.env, ...tools.env };
    expect(execFileSync(tools.pnpm!.command, ['--version'], { cwd: tools.binDir, env, encoding: 'utf8' }).trim()).toBe(tools.pnpm!.version);
    expect(execFileSync(tools.node, [tools.kit!.bin, 'create', '--help'], { env, encoding: 'utf8' })).toMatch(/create <new-folder>/);
    // Ri's bin folder and Ri's Node come first, so a kit script's `node` and `pnpm` are Ri's.
    const [bin, nodeDir, riNodeDir] = tools.env.PATH.split(path.delimiter);
    expect(bin).toBe(tools.binDir);
    expect(nodeDir).toBe(path.dirname(tools.node));
    // Ri's own Node folder follows, for its npm and npx.
    expect(riNodeDir).toBe(path.dirname(process.execPath));
    expect(execFileSync('/bin/sh', ['-c', 'command -v pnpm; command -v node'], { env, encoding: 'utf8' }).trim().split('\n'))
      .toEqual([path.join(tools.binDir, 'pnpm'), tools.node]);
  });

  it('leaves the carried pnpm out of Ri\'s own binaries', () => {
    expect(fs.existsSync(path.resolve('node_modules/.bin/pnpm'))).toBe(false);
  });
});

describe('the Node apps run on', () => {
  it('outlives the Ri release it came from, and the kit sees its own stable path', () => {
    // A release's Node, which Ri later prunes.
    const release = scratch();
    const releaseNode = path.join(release, 'node');
    fs.linkSync(process.execPath, releaseNode);
    const kept = appNode(releaseNode, 'v0.0.0-test');
    expect(kept).toBe(path.join(getRuntimeBaseDir(), 'app-node', `v0.0.0-test-${process.platform}-${process.arch}`, 'bin', 'node'));
    // Asked again, it's the same file, not a fresh copy.
    const inode = fs.statSync(kept).ino;
    expect(appNode(releaseNode, 'v0.0.0-test')).toBe(kept);
    expect(fs.statSync(kept).ino).toBe(inode);
    fs.rmSync(release, { recursive: true, force: true });
    // What the kit writes into the app's service is this path, and it still runs.
    expect(execFileSync(kept, ['-p', 'process.execPath'], { encoding: 'utf8' }).trim()).toBe(kept);
  });
});

describe('the computer\'s git', () => {
  it('takes the first git on the PATH that can run', () => {
    const root = scratch();
    fakeTool(path.join(root, 'a'), 'git', 0o644);
    const real = fakeTool(path.join(root, 'b'), 'git');
    expect(findComputerGit({ pathEnv: [path.join(root, 'missing'), path.join(root, 'a'), path.join(root, 'b')].join(path.delimiter) })).toBe(real);
    expect(findComputerGit({ pathEnv: path.join(root, 'a') })).toBeNull();
    expect(findComputerGit({ pathEnv: path.join(root, 'b'), skip: [path.join(root, 'b')] })).toBeNull();
  });

  it('never runs macOS\'s placeholder git, which opens Apple\'s installer, unless the developer tools are there', () => {
    const root = scratch();
    const placeholder = path.join(root, 'usr-bin');
    fs.mkdirSync(placeholder);
    fs.symlinkSync('/usr/bin/git', path.join(placeholder, 'git'));
    const homebrew = fakeTool(path.join(root, 'homebrew'), 'git');
    const pathEnv = [placeholder, path.join(root, 'homebrew')].join(path.delimiter);
    if (!fs.existsSync('/usr/bin/git')) return;
    const asked = vi.fn(() => false);
    expect(findComputerGit({ pathEnv, platform: 'darwin', macToolsInstalled: asked })).toBe(homebrew);
    expect(asked).toHaveBeenCalled();
    expect(findComputerGit({ pathEnv: placeholder, platform: 'darwin', macToolsInstalled: () => false })).toBeNull();
    expect(findComputerGit({ pathEnv: placeholder, platform: 'darwin', macToolsInstalled: () => true })).toBe(path.join(placeholder, 'git'));
    // Elsewhere /usr/bin/git is just git.
    expect(findComputerGit({ pathEnv: placeholder, platform: 'linux', macToolsInstalled: () => false })).toBe(path.join(placeholder, 'git'));
  });

  it('says how to get git, in plain words', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      expect(gitHelp(platform)).toMatch(/git/);
      expect(gitHelp(platform)).not.toMatch(/—|;/);
    }
    expect(gitHelp('darwin')).toContain('xcode-select --install');
  });
});

describe('launchers and PATH', () => {
  it('quotes paths in the launchers it writes', () => {
    const launchers = planLaunchers({ node: "/opt/Ri's app/node", pnpmScript: '/r/pnpm/bin/pnpm.cjs', git: null });
    expect(launchers.pnpm).toContain(`exec '/opt/Ri'\\''s app/node' '/r/pnpm/bin/pnpm.cjs' "$@"`);
    expect(launchers.git).toBeNull();
    expect(planLaunchers({ node: '/n', pnpmScript: null, git: '/usr/local/bin/git' }).git).toContain(`exec '/usr/local/bin/git' "$@"`);
  });

  it('puts Ri\'s bin folder, the apps\' Node and Ri\'s Node first, once each', () => {
    expect(toolchainPath('/w/bin', '/rt/app-node/v26/bin/node', ['/usr/bin', '/ri/node/bin', '', '/w/bin', '/bin'].join(path.delimiter), '/ri/node/bin/node'))
      .toBe(['/w/bin', '/rt/app-node/v26/bin', '/ri/node/bin', '/usr/bin', '/bin'].join(path.delimiter));
  });

  it('finds the kit\'s one command without knowing its name', () => {
    expect(kitCommandPath('/k/package.json', { bin: './bin/x.mjs' })).toBe('/k/bin/x.mjs');
    expect(kitCommandPath('/k/package.json', { bin: { anything: './bin/y.mjs' } })).toBe('/k/bin/y.mjs');
    expect(kitCommandPath('/k/package.json', { bin: { a: './a', b: './b' } })).toBeNull();
    expect(kitCommandPath('/k/package.json', {})).toBeNull();
    // Its name, as `pnpm exec <name>` runs it inside an app.
    expect(kitCommandName({ name: '@scope/the-kit', bin: './bin/x.mjs' })).toBe('the-kit');
    expect(kitCommandName({ name: '@scope/the-kit', bin: { anything: './bin/y.mjs' } })).toBe('anything');
    expect(kitCommandName({ bin: { a: './a', b: './b' } })).toBeNull();
    expect(kitCommandName({ bin: './bin/x.mjs' })).toBeNull();
    expect(kitCommandName({ bin: { 'rm -rf': './x' } })).toBeNull();
  });
});
