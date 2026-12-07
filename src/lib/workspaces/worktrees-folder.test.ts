import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthConfig, writeAuthConfig } from '@/lib/auth/config-file';
import { APP_ROOT_ENV, CONFIG_DIR_ENV, WORK_DIR_ENV } from '@/lib/config/paths';
import {
  DRIVE_TIMEOUT_MS,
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const agent = { slug: 'bounce', worktreeRoot: null };

describe('worktrees folder', () => {
  it("uses Ri's own folder until one is chosen", async () => {
    expect(defaultWorktreesFolder()).toBe(path.join(root, '.work', 'worktrees'));
    expect(worktreesFolder()).toBe(defaultWorktreesFolder());
    expect(await worktreesFolderSettings()).toEqual({ folder: defaultWorktreesFolder(), defaultFolder: defaultWorktreesFolder(), chosen: false, available: true, problem: null });
    expect(await worktreeRootForAgent(agent)).toBe(path.join(root, '.work', 'worktrees', 'bounce'));
  });

  it('follows the work folder override', async () => {
    process.env[WORK_DIR_ENV] = path.join(sandbox, 'work');
    expect(await worktreeRootForAgent(agent)).toBe(path.join(sandbox, 'work', 'worktrees', 'bounce'));
  });

  it('puts every agent without a root of its own in the chosen folder, which it makes', async () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    const settings = await setWorktreesFolder(chosen);
    expect(settings).toEqual({ folder: chosen, defaultFolder: defaultWorktreesFolder(), chosen: true, available: true, problem: null });
    expect(fs.statSync(chosen).isDirectory()).toBe(true);
    expect(readAuthConfig()?.worktreesDir).toBe(chosen);
    expect(await worktreeRootForAgent(agent)).toBe(path.join(chosen, 'bounce'));
    expect(await worktreeRootForAgent({ slug: 'skilled', worktreeRoot: null })).toBe(path.join(chosen, 'skilled'));
  });

  it("keeps an agent's own Worktree root first", async () => {
    await setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
    expect(await worktreeRootForAgent({ slug: 'bounce', worktreeRoot: '/elsewhere/bounce' })).toBe('/elsewhere/bounce');
  });

  it('tidies what was typed: spaces, a trailing slash, ~ and dots', async () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    expect((await setWorktreesFolder(`  ${chosen}/  `)).folder).toBe(chosen);
    expect((await setWorktreesFolder(`${chosen}/../worktrees`)).folder).toBe(chosen);
    const realHome = process.env.HOME;
    process.env.HOME = sandbox;
    try {
      expect((await setWorktreesFolder('~/Dev/wt')).folder).toBe(path.join(sandbox, 'Dev', 'wt'));
    } finally {
      process.env.HOME = realHome;
    }
  });

  it("goes back to Ri's own folder with null, an empty string, or Ri's folder itself", async () => {
    for (const reset of [null, '', '   ', defaultWorktreesFolder()]) {
      await setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
      const settings = await setWorktreesFolder(reset);
      expect(settings.chosen).toBe(false);
      expect(settings.folder).toBe(defaultWorktreesFolder());
      expect(readAuthConfig()?.worktreesDir).toBeNull();
    }
  });

  it("keeps the config's other settings", async () => {
    writeAuthConfig({ appsDir: '/Users/me/apps', lastPort: 4224 });
    await setWorktreesFolder(path.join(sandbox, 'Dev', 'worktrees'));
    await setWorktreesFolder(null);
    expect(readAuthConfig()).toMatchObject({ appsDir: '/Users/me/apps', lastPort: 4224, worktreesDir: null });
  });

  it('refuses a relative path', async () => {
    await expect(setWorktreesFolder('worktrees')).rejects.toThrow(WorktreesFolderError);
    await expect(setWorktreesFolder('./Dev/worktrees')).rejects.toThrow('Use a full path for the worktrees folder');
    expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
  });

  it('refuses a file', async () => {
    const file = path.join(sandbox, 'not-a-folder');
    fs.writeFileSync(file, '');
    await expect(setWorktreesFolder(file)).rejects.toThrow('is a file');
    expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)("refuses a folder it can't make, like one on a drive that isn't connected", async () => {
    const locked = path.join(sandbox, 'Volumes');
    fs.mkdirSync(locked, { mode: 0o555 });
    try {
      let error: unknown;
      try { await setWorktreesFolder(path.join(locked, 'Dev', 'worktrees')); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(WorktreesFolderError);
      expect((error as WorktreesFolderError).code).toBe('unavailable');
      expect((error as Error).message).toContain('connect the drive');
      expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
    } finally {
      fs.chmodSync(locked, 0o755);
    }
  });

  it("won't start a worktree when the chosen folder is gone, rather than making it somewhere else", async () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    await setWorktreesFolder(chosen);
    fs.rmSync(path.join(sandbox, 'Dev'), { recursive: true });
    expect(await worktreesFolderSettings()).toMatchObject({ folder: chosen, chosen: true, available: false, problem: 'missing' });
    let error: unknown;
    try { await worktreeRootForAgent(agent); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(WorktreesFolderError);
    expect((error as WorktreesFolderError).code).toBe('unavailable');
    expect((error as Error).message).toContain(chosen);
    expect(fs.existsSync(chosen)).toBe(false);
    // An agent with its own root isn't affected.
    expect(await worktreeRootForAgent({ slug: 'bounce', worktreeRoot: '/elsewhere/bounce' })).toBe('/elsewhere/bounce');
  });

  it('ignores a folder edited into the config by hand that is not a full path', async () => {
    writeAuthConfig({ worktreesDir: 'relative/worktrees' });
    expect((await worktreesFolderSettings()).chosen).toBe(false);
    expect(await worktreeRootForAgent(agent)).toBe(path.join(defaultWorktreesFolder(), 'bounce'));
  });
  it('makes a removed folder again when it is saved again', async () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    await setWorktreesFolder(chosen);
    fs.rmSync(chosen, { recursive: true });
    expect((await worktreesFolderSettings()).problem).toBe('missing');
    expect(await setWorktreesFolder(chosen)).toMatchObject({ folder: chosen, available: true, problem: null });
    expect(fs.statSync(chosen).isDirectory()).toBe(true);
    expect(await worktreeRootForAgent(agent)).toBe(path.join(chosen, 'bounce'));
  });

  it('says so when the chosen folder became a file', async () => {
    const chosen = path.join(sandbox, 'Dev', 'worktrees');
    await setWorktreesFolder(chosen);
    fs.rmSync(chosen, { recursive: true });
    fs.writeFileSync(chosen, '');
    expect((await worktreesFolderSettings()).problem).toBe('file');
    await expect(worktreeRootForAgent(agent)).rejects.toThrow('is a file now');
  });

  it("refuses a folder inside Ri's own, where Ri may clear things", async () => {
    for (const inside of [root, path.join(root, 'projects'), path.join(root, '.work'), path.join(root, '.work', 'worktrees', 'bounce')]) {
      await expect(setWorktreesFolder(inside)).rejects.toThrow("inside Ri's own folder");
    }
    process.env[WORK_DIR_ENV] = path.join(sandbox, 'work');
    await expect(setWorktreesFolder(path.join(sandbox, 'work', 'clones'))).rejects.toThrow("inside Ri's own folder");
    expect(readAuthConfig()?.worktreesDir ?? null).toBeNull();
    // A sibling whose name starts the same is outside.
    expect((await setWorktreesFolder(`${root}-worktrees`)).chosen).toBe(true);
  });

  it("gives up on a drive that doesn't answer, without blocking, and asks it only once", async () => {
    const chosen = path.join(sandbox, 'Hung', 'worktrees');
    writeAuthConfig({ worktreesDir: chosen });
    vi.useFakeTimers();
    const stat = vi.spyOn(fs.promises, 'stat').mockImplementation(() => new Promise(() => {}));
    const settings = worktreesFolderSettings();
    const looking = worktreeRootForAgent(agent).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(DRIVE_TIMEOUT_MS);
    expect(await settings).toMatchObject({ folder: chosen, available: false, problem: 'unresponsive' });
    const error = await looking;
    expect(error).toBeInstanceOf(WorktreesFolderError);
    expect((error as Error).message).toContain("isn't responding");
    // The one hung look is shared, not repeated for every caller.
    expect(stat).toHaveBeenCalledTimes(1);
  });
});
