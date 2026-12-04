/**
 * Where new chats' worktrees go on this computer (guide: Chats, "Where worktrees live").
 *
 * Each agent's worktrees sit in `<worktrees folder>/<agent slug>/`. The worktrees folder is this
 * computer's own choice, kept in its config (`worktreesDir`), so every agent without a Worktree
 * root of its own follows it, and other devices keep using theirs. Unset, it's
 * `<work-dir>/worktrees`, Ri's own scratch space.
 *
 * A chosen folder is often on an external drive, which may not be connected. Making the folder
 * then would put the worktrees on the internal disk without a word, or fail with a bare
 * permission error under `/Volumes`. So Ri makes a chosen folder only when the person sets it, and
 * a new worktree needs it to be there already (`worktreeRootForAgent`). The agent's folder inside
 * it is still made on demand, as before.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthConfig, writeAuthConfig } from '@/lib/auth/config-file';
import { getWorkDir } from '@/lib/config/paths';

export class WorktreesFolderError extends Error {
  constructor(readonly code: 'invalid' | 'unavailable', message: string) {
    super(message);
    this.name = 'WorktreesFolderError';
  }
}

export interface WorktreesFolderSettings {
  /** The folder new chats' worktrees go in, one folder per agent inside it. */
  folder: string;
  /** Ri's own, used while the person hasn't chosen one. */
  defaultFolder: string;
  /** Whether the person chose `folder`. */
  chosen: boolean;
  /** Whether `folder` is there now. False for a chosen folder on a drive that isn't connected, or one that was moved. */
  available: boolean;
}

/** Ri's own worktrees folder on this computer. */
export function defaultWorktreesFolder(): string {
  return path.join(/* turbopackIgnore: true */ getWorkDir(), 'worktrees');
}

/** The folder the person chose. One edited into the config by hand that isn't a full path doesn't count. */
function chosenFolder(): string | null {
  const dir = readAuthConfig()?.worktreesDir?.trim();
  return dir && path.isAbsolute(dir) ? dir : null;
}

function isFolder(dir: string): boolean {
  try {
    return fs.statSync(/* turbopackIgnore: true */ dir).isDirectory();
  } catch {
    return false;
  }
}

/** The worktrees folder in effect on this computer: the chosen one, or Ri's own. */
export function worktreesFolder(): string {
  return chosenFolder() ?? defaultWorktreesFolder();
}

export function worktreesFolderSettings(): WorktreesFolderSettings {
  const chosen = chosenFolder();
  // Ri makes its own folder whenever it needs it, so only a chosen one can be missing.
  return { folder: chosen ?? defaultWorktreesFolder(), defaultFolder: defaultWorktreesFolder(), chosen: !!chosen, available: !chosen || isFolder(chosen) };
}

/** `~` and `~/x` mean the home folder, the way people type them. */
function expandHome(input: string): string {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/')) return path.join(/* turbopackIgnore: true */ os.homedir(), input.slice(2));
  return input;
}

/**
 * Choose the worktrees folder for this computer, or pass null (or an empty string, or Ri's own
 * folder) to go back to Ri's own. Ri makes a chosen folder that isn't there yet, and refuses one it
 * can't make or write to, so a drive that isn't connected is caught now rather than at the next chat.
 * Chats that already have a worktree keep it where it is.
 */
export function setWorktreesFolder(input: string | null): WorktreesFolderSettings {
  const typed = input?.trim() || null;
  if (!typed) {
    writeAuthConfig({ worktreesDir: null });
    return worktreesFolderSettings();
  }
  const expanded = expandHome(typed);
  if (!path.isAbsolute(expanded)) {
    throw new WorktreesFolderError('invalid', 'Use a full path for the worktrees folder, like /Volumes/Dev/worktrees.');
  }
  const folder = path.resolve(/* turbopackIgnore: true */ expanded);
  if (folder === defaultWorktreesFolder()) {
    writeAuthConfig({ worktreesDir: null });
    return worktreesFolderSettings();
  }
  if (fs.existsSync(/* turbopackIgnore: true */ folder) && !isFolder(folder)) {
    throw new WorktreesFolderError('invalid', `${folder} is a file. Choose a folder for worktrees.`);
  }
  try {
    fs.mkdirSync(/* turbopackIgnore: true */ folder, { recursive: true });
  } catch {
    throw new WorktreesFolderError('unavailable', `Ri couldn't make ${folder}. If it's on an external drive, connect the drive and try again.`);
  }
  try {
    fs.accessSync(/* turbopackIgnore: true */ folder, fs.constants.W_OK);
  } catch {
    throw new WorktreesFolderError('unavailable', `Ri can't write to ${folder}. Choose a folder you can write to.`);
  }
  writeAuthConfig({ worktreesDir: folder });
  return worktreesFolderSettings();
}

/**
 * The folder a new worktree of this agent goes in: the agent's own Worktree root, or its folder
 * inside this computer's worktrees folder. Throws when the chosen worktrees folder isn't there,
 * instead of making it somewhere the person didn't mean.
 */
export function worktreeRootForAgent(ws: { slug: string; worktreeRoot: string | null }): string {
  if (ws.worktreeRoot) return ws.worktreeRoot;
  const chosen = chosenFolder();
  if (chosen && !isFolder(chosen)) {
    throw new WorktreesFolderError(
      'unavailable',
      `The worktrees folder, ${chosen}, isn't there. If it's on an external drive, connect the drive. Or choose another folder in Settings, under This computer.`,
    );
  }
  return path.join(/* turbopackIgnore: true */ chosen ?? defaultWorktreesFolder(), ws.slug);
}
