/**
 * Where new chats' worktrees go on this computer (guide: Chats, "Where worktrees live").
 *
 * Each agent's worktrees sit in `<worktrees folder>/<agent slug>/`. The worktrees folder is the
 * choice of the computer running this Home, kept in its config (`worktreesDir`), so every agent
 * without a Worktree root of its own follows it. Unset, it's `<work-dir>/worktrees`, Ri's own
 * scratch space. A device that runs chats for the Home uses its own config, which its settings
 * don't change: a connected Home never chooses paths on a device.
 *
 * A chosen folder is often on an external drive, which may not be connected. Making the folder
 * then would put the worktrees on the internal disk without a word, or fail with a bare
 * permission error under `/Volumes`. So Ri makes a chosen folder only when the person sets it, and
 * a new worktree needs it to be there already (`worktreeRootForAgent`). The agent's folder inside
 * it is still made on demand, as before.
 *
 * Every look at the chosen folder is asynchronous and gives up after `DRIVE_TIMEOUT_MS`. A slow
 * or hung drive must never stall the server's one thread, and one hung look is shared rather
 * than repeated, so a drive that never answers holds one of libuv's few file threads, not all.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthConfig, writeAuthConfig } from '@/lib/auth/config-file';
import { getAppRoot, getWorkDir } from '@/lib/config/paths';
import { processState } from '@/lib/process-state';

export class WorktreesFolderError extends Error {
  constructor(readonly code: 'invalid' | 'unavailable', message: string) {
    super(message);
    this.name = 'WorktreesFolderError';
  }
}

/** Why a chosen folder can't take worktrees now. */
export type WorktreesFolderProblem = 'missing' | 'file' | 'denied' | 'unresponsive';

export interface WorktreesFolderSettings {
  /** The folder new chats' worktrees go in, one folder per agent inside it. */
  folder: string;
  /** Ri's own, used while the person hasn't chosen one. */
  defaultFolder: string;
  /** Whether the person chose `folder`. */
  chosen: boolean;
  /** Whether `folder` can take worktrees now. False for a chosen folder on a drive that isn't connected, or one that was removed. */
  available: boolean;
  /** Why it can't, when it can't. */
  problem: WorktreesFolderProblem | null;
}

/** Long enough for a spun-down disk to wake, short enough that a hung one is reported. */
export const DRIVE_TIMEOUT_MS = 10_000;

/** Ri's own worktrees folder on this computer. */
export function defaultWorktreesFolder(): string {
  return path.join(/* turbopackIgnore: true */ getWorkDir(), 'worktrees');
}

/** The folder the person chose. One edited into the config by hand that isn't a full path doesn't count. */
function chosenFolder(): string | null {
  const dir = readAuthConfig()?.worktreesDir?.trim();
  return dir && path.isAbsolute(dir) ? dir : null;
}

/** The worktrees folder in effect on this computer: the chosen one, or Ri's own. Reads only the config. */
export function worktreesFolder(): string {
  return chosenFolder() ?? defaultWorktreesFolder();
}

class DriveTimeout extends Error {}

/** `work`, unless the drive takes longer than DRIVE_TIMEOUT_MS to answer. */
export async function withinDriveTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DriveTimeout()), DRIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function problemOf(err: unknown): WorktreesFolderProblem {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return 'denied';
  if (code === 'ENOTDIR') return 'file';
  return 'missing';
}

/** Looks in flight, by folder, so a hung drive is asked once however many times Ri needs the answer. */
const looking = processState('workspaces:worktrees-folder-looks', () => new Map<string, Promise<WorktreesFolderProblem | null>>());

function look(dir: string): Promise<WorktreesFolderProblem | null> {
  let pending = looking.get(dir);
  if (!pending) {
    pending = fs.promises
      .stat(/* turbopackIgnore: true */ dir)
      .then((stat) => (stat.isDirectory() ? null : 'file' as const), problemOf)
      .finally(() => looking.delete(dir));
    looking.set(dir, pending);
  }
  return pending;
}

/** Why `dir` can't take worktrees now, or null when it can. */
async function folderProblem(dir: string): Promise<WorktreesFolderProblem | null> {
  try {
    return await withinDriveTimeout(look(dir));
  } catch (err) {
    if (err instanceof DriveTimeout) return 'unresponsive';
    throw err;
  }
}

export async function worktreesFolderSettings(): Promise<WorktreesFolderSettings> {
  const chosen = chosenFolder();
  // Ri makes its own folder whenever it needs it, so only a chosen one can be missing.
  const problem = chosen ? await folderProblem(chosen) : null;
  return { folder: chosen ?? defaultWorktreesFolder(), defaultFolder: defaultWorktreesFolder(), chosen: !!chosen, available: !problem, problem };
}

/** `~` and `~/x` mean the home folder, the way people type them. */
function expandHome(input: string): string {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/')) return path.join(/* turbopackIgnore: true */ os.homedir(), input.slice(2));
  return input;
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(/* turbopackIgnore: true */ parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The one of Ri's own folders that `folder` is in, if it's in one. */
function risFolderWith(folder: string): string | null {
  return [getAppRoot(), getWorkDir()].find((own) => isInside(folder, own)) ?? null;
}

/** What went wrong making or writing to a chosen folder, in words that say what to do. */
function cannotUse(folder: string, err: unknown): WorktreesFolderError {
  if (err instanceof DriveTimeout) return new WorktreesFolderError('unavailable', `The drive with ${folder} isn't responding. Try again once it is.`);
  const code = (err as NodeJS.ErrnoException | null)?.code;
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      // Under /Volumes, a drive that isn't connected looks like a folder Ri may not write to.
      return new WorktreesFolderError('unavailable', `Ri couldn't make ${folder}. If it's on an external drive, connect the drive and try again. Otherwise choose a folder you can write to.`);
    case 'EEXIST':
    case 'ENOTDIR':
      return new WorktreesFolderError('invalid', `Part of ${folder} is a file. Choose a folder for worktrees.`);
    case 'EROFS':
      return new WorktreesFolderError('unavailable', `${folder} is on a drive Ri can only read. Choose another folder.`);
    case 'ENOSPC':
      return new WorktreesFolderError('unavailable', `There's no space left on the drive with ${folder}.`);
    default:
      return new WorktreesFolderError('unavailable', `Ri couldn't use ${folder}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Choose the worktrees folder for this computer, or pass null (or an empty string, or Ri's own
 * folder) to go back to Ri's own. Ri makes a chosen folder that isn't there yet, and refuses one it
 * can't make or write to, so a drive that isn't connected is caught now rather than at the next chat.
 * Saving the same folder again makes it again after it was removed.
 * Chats that already have a worktree keep it where it is.
 */
export async function setWorktreesFolder(input: string | null): Promise<WorktreesFolderSettings> {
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
  // Ri manages what's in its own folders and may clear them, so worktrees stay out.
  const own = risFolderWith(folder);
  if (own) throw new WorktreesFolderError('invalid', `${folder} is inside Ri's own folder, ${own}. Choose a folder outside it.`);
  try {
    // Succeeds only for a folder: a file there, or in the way, fails with EEXIST or ENOTDIR.
    await withinDriveTimeout(fs.promises.mkdir(/* turbopackIgnore: true */ folder, { recursive: true }));
  } catch (err) {
    throw cannotUse(folder, err);
  }
  try {
    await withinDriveTimeout(fs.promises.access(/* turbopackIgnore: true */ folder, fs.constants.W_OK));
  } catch (err) {
    if (err instanceof DriveTimeout) throw cannotUse(folder, err);
    throw new WorktreesFolderError('unavailable', `Ri can't write to ${folder}. Choose a folder you can write to.`);
  }
  writeAuthConfig({ worktreesDir: folder });
  return worktreesFolderSettings();
}

/** Why a new worktree can't go in the chosen folder, said where the chat shows it. */
function unavailableMessage(folder: string, problem: WorktreesFolderProblem): string {
  const elsewhere = 'Or choose another folder in Settings, under This computer.';
  switch (problem) {
    case 'missing':
      return `The worktrees folder, ${folder}, isn't there. If it's on an external drive, connect the drive. If it was removed, save it again in Settings, under This computer, to make it again, or choose another folder there.`;
    case 'file':
      return `The worktrees folder, ${folder}, is a file now. Choose another folder in Settings, under This computer.`;
    case 'denied':
      return `Ri isn't allowed to open the worktrees folder, ${folder}. Check its permissions. ${elsewhere}`;
    case 'unresponsive':
      return `The drive with the worktrees folder, ${folder}, isn't responding. Try again once it is. ${elsewhere}`;
  }
}

/**
 * The folders the person chose for worktrees, which Ri never makes again by itself, so one that's
 * missing may be on a drive that isn't connected. An agent's Worktree root inside Ri's own folder
 * isn't one: that's on the computer's own disk, and Ri makes it again whenever it needs it.
 */
function foldersThePersonChose(worktreeRoot: string | null): string[] {
  const folders = [chosenFolder()];
  if (worktreeRoot && path.isAbsolute(worktreeRoot) && !risFolderWith(worktreeRoot)) folders.push(worktreeRoot);
  return folders.filter((folder) => folder !== null);
}

/** Where a Mac puts the drives connected to it, each as a folder that's there only while it's connected. */
const MAC_DRIVES = process.platform === 'darwin' ? '/Volumes' : null;

/**
 * Whether the drive `target` is on isn't connected. Ejecting a drive can leave its empty folder
 * behind, so being there isn't enough: a connected one is a different device from the folder it's in.
 */
async function driveIsAway(target: string, drives: string | null): Promise<boolean> {
  if (!drives || !isInside(target, drives)) return false;
  const name = path.relative(/* turbopackIgnore: true */ drives, target).split(path.sep)[0];
  if (!name) return false;
  try {
    const [drive, holder] = await withinDriveTimeout(Promise.all([
      fs.promises.stat(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ drives, name)),
      fs.promises.stat(/* turbopackIgnore: true */ drives),
    ]));
    return drive.dev === holder.dev;
  } catch {
    return true;
  }
}

/**
 * Why a chat's worktree that isn't at its path may only be out of reach, in words for the person,
 * or null when it's there or really gone (removed, or pruned).
 *
 * The difference matters: a worktree that's gone is made again, and the chat starts over in it. One
 * on a drive that isn't connected still holds the chat's work, so Ri leaves the chat pointing at it
 * and the chat carries on there once the drive is back.
 *
 * `worktreeRoot` is the agent's own Worktree root, when it has one.
 */
export async function worktreeOutOfReach(worktreePath: string, worktreeRoot: string | null, drives: string | null = MAC_DRIVES): Promise<string | null> {
  let problem = await folderProblem(worktreePath);
  if (problem !== 'denied' && problem !== 'unresponsive') {
    if (!problem) return null;
    if (await driveIsAway(worktreePath, drives)) problem = 'missing';
    else {
      problem = null;
      for (const folder of foldersThePersonChose(worktreeRoot)) {
        if (isInside(worktreePath, folder)) problem ??= await folderProblem(folder);
      }
    }
  }
  switch (problem) {
    case null:
      return null;
    case 'missing':
    case 'file':
      return `Ri can't find the drive or folder with this chat's work, ${worktreePath}. Connect the drive and try again. The chat carries on there once it's back. If it's gone for good, start a new chat.`;
    case 'denied':
      return `Ri isn't allowed to open the folder with this chat's work, ${worktreePath}. Check its permissions and try again.`;
    case 'unresponsive':
      return `The drive with this chat's work, ${worktreePath}, isn't responding. Try again once it is.`;
  }
}

/**
 * The folder a new worktree of this agent goes in: the agent's own Worktree root, or its folder
 * inside this computer's worktrees folder. Throws when the chosen worktrees folder can't take it,
 * instead of making it somewhere the person didn't mean.
 */
export async function worktreeRootForAgent(ws: { slug: string; worktreeRoot: string | null }): Promise<string> {
  if (ws.worktreeRoot) return ws.worktreeRoot;
  const chosen = chosenFolder();
  if (chosen) {
    const problem = await folderProblem(chosen);
    if (problem) throw new WorktreesFolderError('unavailable', unavailableMessage(chosen, problem));
  }
  return path.join(/* turbopackIgnore: true */ chosen ?? defaultWorktreesFolder(), ws.slug);
}
