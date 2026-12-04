import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthConfig, writeAuthConfig } from '@/lib/auth/config-file';
import { APP_ROOT_ENV, CONFIG_DIR_ENV, WORK_DIR_ENV } from '@/lib/config/paths';
import {
  WorktreesFolderError,
  defaultWorktreesFolder,
  setWorktreesFolder,
  worktreeRootForAgent,
  worktreesFolder,
  worktreesFolderSettings,
} from './worktrees-folder';

let sandbox: string;
let root: string;
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = { [APP_ROOT_ENV]: process.env[APP_ROOT_ENV], [CONFIG_DIR_ENV]: process.env[CONFIG_DIR_ENV], [WORK_DIR_ENV]: process.env[WORK_DIR_ENV] };
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'worktrees-folder-test-'));
  root = path.join(sandbox, 'home');
  fs.mkdirSync(root);
  process.env[APP_ROOT_ENV] = root;
  delete process.env[CONFIG_DIR_ENV];
  delete process.env[WORK_DIR_ENV];
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const agent = { slug: 'bounce', worktreeRoot: null };

describe('worktrees folder', () => {
  it("uses Ri's own folder until one is chosen", () => {
    expect(defaultWorktreesFolder()).toBe(path.join(root, '.work', 'worktrees'));
    expect(worktreesFolder()).toBe(defaultWorktreesFolder());
    expect(worktreesFolderSettings()).toEqual({ folder: defaultWorktreesFolder(), defaultFolder: defaultWorktreesFolder(), chosen: false, available: true });
    expect(worktreeRootForAgent(agent)).toBe(path.join(root, '.work', 'worktrees', 'bounce'));
  });

  it('follows the work folder override', () => {
    process.env[WORK_DIR_ENV] = path.join(sandbox, 'work');
    expect(worktreeRootForAgent(agent)).toBe(path.join(sandbox, 'work', 'worktrees', 'bounce'));
  });

  it('puts every agent without a root of its own in the chosen folder, which it makes', () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    const settings = setWorktreesFolder(chosen);
    expect(settings).toEqual({ folder: chosen, defaultFolder: defaultWorktreesFolder(), chosen: true, available: true });
    expect(fs.statSync(chosen).isDirectory()).toBe(true);
    expect(readAuthConfig()?.worktreesDir).toBe(chosen);
    expect(worktreeRootForAgent(agent)).toBe(path.join(chosen, 'bounce'));
    expect(worktreeRootForAgent({ slug: 'skilled', worktreeRoot: null })).toBe(path.join(chosen, 'skilled'));
  });

  it("keeps an agent's own Worktree root first", () => {
    setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
    expect(worktreeRootForAgent({ slug: 'bounce', worktreeRoot: '/elsewhere/bounce' })).toBe('/elsewhere/bounce');
  });

  it('tidies what was typed: spaces, a trailing slash, ~ and dots', () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    expect(setWorktreesFolder(`  ${chosen}/  `).folder).toBe(chosen);
    expect(setWorktreesFolder(`${chosen}/../worktrees`).folder).toBe(chosen);
    const realHome = process.env.HOME;
    process.env.HOME = sandbox;
    try {
      expect(setWorktreesFolder('~/Dev/wt').folder).toBe(path.join(sandbox, 'Dev', 'wt'));
    } finally {
      process.env.HOME = realHome;
    }
  });

  it("goes back to Ri's own folder with null, an empty string, or Ri's folder itself", () => {
    for (const reset of [null, '', '   ', defaultWorktreesFolder()]) {
      setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
      const settings = setWorktreesFolder(reset);
      expect(settings.chosen).toBe(false);
      expect(settings.folder).toBe(defaultWorktreesFolder());
      expect(readAuthConfig()?.worktreesDir).toBeNull();
    }
  });

  it("keeps the config's other settings", () => {
    writeAuthConfig({ appsDir: '/Users/me/apps', lastPort: 4224 });
    setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
    setWorktreesFolder(null);
    expect(readAuthConfig()).toMatchObject({ appsDir: '/Users/me/apps', lastPort: 4224, worktreesDir: null });
  });

  it('refuses a relative path', () => {
    expect(() => setWorktreesFolder('worktrees')).toThrow(WorktreesFolderError);
    expect(() => setWorktreesFolder('./Dev/worktrees')).toThrow('Use a full path for the worktrees folder');
    expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
  });

  it('refuses a file', () => {
    const file = path.join(sandbox, 'not-a-folder');
    fs.writeFileSync(file, '');
    expect(() => setWorktreesFolder(file)).toThrow('is a file');
    expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)("refuses a folder it can't make, like one on a drive that isn't connected", () => {
    const locked = path.join(sandbox, 'Volumes');
    fs.mkdirSync(locked, { mode: 0o555 });
    try {
      let error: unknown;
      try { setWorktreesFolder(path.join(locked, 'Dev', 'worktrees')); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(WorktreesFolderError);
      expect((error as WorktreesFolderError).code).toBe('unavailable');
      expect((error as Error).message).toContain('connect the drive');
      expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
    } finally {
      fs.chmodSync(locked, 0o755);
    }
  });

  it("won't start a worktree when the chosen folder is gone, rather than making it somewhere else", () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    setWorktreesFolder(chosen);
    fs.rmSync(path.join(sandbox, 'Dev'), { recursive: true });
    expect(worktreesFolderSettings()).toMatchObject({ folder: chosen, chosen: true, available: false });
    let error: unknown;
    try { worktreeRootForAgent(agent); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(WorktreesFolderError);
    expect((error as WorktreesFolderError).code).toBe('unavailable');
    expect((error as Error).message).toContain(chosen);
    expect(fs.existsSync(chosen)).toBe(false);
    // An agent with its own root isn't affected.
    expect(worktreeRootForAgent({ slug: 'bounce', worktreeRoot: '/elsewhere/bounce' })).toBe('/elsewhere/bounce');
  });

  it('ignores a folder edited into the config by hand that is not a full path', () => {
    writeAuthConfig({ worktreesDir: 'relative/worktrees' });
    expect(worktreesFolderSettings().chosen).toBe(false);
    expect(worktreeRootForAgent(agent)).toBe(path.join(defaultWorktreesFolder(), 'bounce'));
  });
});
