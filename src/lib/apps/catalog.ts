/**
 * Adding and updating apps from Ri's catalog (docs/personal-apps.md "The catalog", shared spec §2
 * "The catalog").
 *
 * Add clones the app's repository into the apps folder as its own repository, with its source as
 * the `upstream` remote, checks out the pinned version only if its files match the entry's checksum,
 * then installs and connects it like an app made with New app.
 *
 * The catalog is the one Ri shipped with, or a newer one from the hosted feed (catalog-feed.ts).
 * Add and Update work the same from either.
 *
 * Update fetches the newer version and checks it the same way. If the person never changed the app,
 * the kit's safe-change command switches the running app straight to it. If they did, Ri opens a
 * change and the builder merges the update with their changes first. The person applies that change
 * as usual, and the switch records the new version once the running commit includes it.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { processState } from '@/lib/process-state';
import { createAppSource, deleteAppSource, listAppSources, listRemovedAppSources, updateAppSource, type AppSourceRecord } from '@/lib/db/queries';
import {
  AppBuildError, appBuildSettings, ensureCommitIdentity, git, installApp, recordCatalogVersion, requireFolder, startChange, switchTo, toolsWithGit,
  type AppJob,
} from './builder';
import { catalogRef, CatalogError, type CatalogEntry } from './catalog-entries';
import { currentCatalogId } from './catalog-renames';
import { removeApp } from './remove';
import { catalogEntry, CATALOG_LIST_WAIT_MS, readCatalog } from './catalog-feed';
import { treeChecksum } from './catalog-checksum';
import { runningCommit } from './status';
import type { AppToolchain } from './toolchain';

type Tools = AppToolchain & { git: string };

export interface CatalogApp extends CatalogEntry {
  /** The app's source in Ri once added. */
  sourceId: string | null;
  personalAppId: string | null;
  /** The catalog version its running release includes. Null until it's installed. */
  installedVersion: string | null;
  /** Added, and the catalog has another version, or the app was renamed. */
  updateAvailable: boolean;
  /** The name the added app has in Ri when the catalog renamed it (catalog-renames.ts), so Update says what it becomes. */
  renamedFrom: string | null;
}

export async function listCatalogApps(): Promise<{ apps: CatalogApp[]; error: string | null }> {
  let entries: CatalogEntry[];
  try { entries = await readCatalog({ waitMs: CATALOG_LIST_WAIT_MS }); }
  catch (error) { return { apps: [], error: error instanceof CatalogError ? error.message : String(error) }; }
  const sources = listAppSources();
  return {
    apps: entries.map((entry) => {
      // Added under this id, or under one the catalog renamed to it.
      const source = sources.find((candidate) => candidate.catalogId === entry.id)
        ?? sources.find((candidate) => !!candidate.catalogId && candidate.catalogId !== entry.id && currentCatalogId(candidate.catalogId) === entry.id);
      const renamed = !!source && source.catalogId !== entry.id;
      return {
        ...entry,
        sourceId: source?.id ?? null,
        personalAppId: source?.personalAppId ?? null,
        installedVersion: source?.catalogVersion ?? null,
        // Against what's running: an app added but not installed yet has nothing to update.
        updateAvailable: !!source?.catalogVersion && (renamed || source.catalogVersion !== entry.version),
        renamedFrom: renamed ? source!.name : null,
      };
    }),
    error: null,
  };
}

async function requireEntry(id: string): Promise<CatalogEntry> {
  let entry: CatalogEntry | null;
  try { entry = await catalogEntry(id); }
  catch (error) { throw new AppBuildError('setup', error instanceof Error ? error.message : String(error)); }
  if (!entry) throw new AppBuildError('not_found', 'That app isn’t in Ri’s catalog.');
  return entry;
}

/**
 * Fetch a catalog version from the app's `upstream` into Ri's ref for it, and check its files
 * against the entry's checksum. Returns the commit.
 */
async function fetchVersion(folder: string, entry: CatalogEntry, tools: Tools): Promise<string> {
  const ref = catalogRef(entry.version);
  try {
    await git(folder, ['fetch', '-q', '--no-tags', 'upstream', `+${entry.version}:${ref}`], tools);
  } catch {
    // A commit the server won't hand out by name: fetch everything and look for it.
    try {
      await git(folder, ['fetch', '-q', '--tags', 'upstream'], tools);
      const { stdout } = await git(folder, ['rev-parse', '--verify', `${entry.version}^{commit}`], tools);
      await git(folder, ['update-ref', ref, stdout.trim()], tools);
    } catch {
      throw new AppBuildError('setup', `Ri couldn’t get ${entry.name} ${entry.version} from ${entry.git}. Check your internet connection and try again.`);
    }
  }
  const commit = (await git(folder, ['rev-parse', '--verify', `${ref}^{commit}`], tools)).stdout.trim();
  const checksum = await treeChecksum(folder, commit, { git: tools.git, env: { ...process.env, ...tools.env } });
  if (checksum !== entry.checksum) {
    await git(folder, ['update-ref', '-d', ref], tools).catch(() => {});
    throw new AppBuildError('setup', `${entry.name} ${entry.version} doesn’t match what Ri’s catalog lists, so Ri didn’t use it. Nothing changed.`);
  }
  return commit;
}

type RequestLike = Pick<Request, 'headers' | 'url'>;

/**
 * Add an app from the catalog: clone its pinned version into the apps folder as its own repository
 * with an `upstream` remote, then install and connect it.
 */
/**
 * The catalog apps an Add is under way for, by catalog id. Two Adds of one app (a double click, two
 * tabs) would otherwise both find no folder and clone into the same place, and the one that failed
 * would remove what the other made. The second is refused while the first runs.
 */
const adding = processState('apps.catalog-adding', () => new Set<string>());

export async function addCatalogApp(id: string, request?: RequestLike, returnTo?: string): Promise<{ source: AppSourceRecord; job: AppJob }> {
  const entry = await requireEntry(id);
  if (adding.has(entry.id)) throw new AppBuildError('conflict', `${entry.name} is already being added.`);
  adding.add(entry.id);
  try { return await addOnce(entry, request, returnTo); }
  finally { adding.delete(entry.id); }
}

async function addOnce(entry: CatalogEntry, request?: RequestLike, returnTo?: string, ready?: () => Promise<void>): Promise<{ source: AppSourceRecord; job: AppJob }> {
  if (listAppSources().some((source) => source.catalogId === entry.id)) throw new AppBuildError('conflict', `${entry.name} is already added.`);
  // Removed before: its folder (with any changes the person made) and its data were kept. Install
  // that folder again rather than clone over it. Its data comes back with it, kept by the app's id.
  const removed = listRemovedAppSources().find((source) => source.catalogId === entry.id);
  if (removed?.folder && fs.existsSync(/* turbopackIgnore: true */ removed.folder)) {
    const source = updateAppSource(removed.id, { removedAt: null })!;
    return { source, job: await installApp(source.id, request, returnTo) };
  }
  // Its folder is gone: start over from the catalog, as a new app.
  if (removed) deleteAppSource(removed.id);
  const settings = appBuildSettings();
  const tools = toolsWithGit();
  const folder = path.join(/* turbopackIgnore: true */ settings.appsDir, entry.id);
  if (fs.existsSync(/* turbopackIgnore: true */ folder)) throw new AppBuildError('conflict', `${folder} already exists. Move it, or add ${entry.name} by hand.`);
  fs.mkdirSync(/* turbopackIgnore: true */ settings.appsDir, { recursive: true });
  // Cloned beside its place and moved in only once it's whole, so a failure removes only what this
  // attempt made, and the folder never exists half cloned.
  const staging = path.join(/* turbopackIgnore: true */ settings.appsDir, `.${entry.id}.adding-${randomUUID()}`);
  try {
    await git(settings.appsDir, ['clone', '-q', '--no-checkout', '--origin', 'upstream', '--', entry.git, staging], tools)
      .catch(() => { throw new AppBuildError('setup', `Ri couldn’t get ${entry.name} from ${entry.git}. Check your internet connection and try again.`); });
    const commit = await fetchVersion(staging, entry, tools);
    // The person's own copy, on their own branch, at the pinned version.
    const branch = (await git(staging, ['symbolic-ref', '--short', 'HEAD'], tools).catch(() => ({ stdout: 'main' }))).stdout.trim() || 'main';
    await git(staging, ['checkout', '-q', '-B', branch, commit], tools);
    await git(staging, ['branch', '--unset-upstream'], tools).catch(() => {});
    await ensureCommitIdentity(staging, tools);
    // Something made the folder meanwhile (the person, another Ri): leave it be.
    if (fs.existsSync(/* turbopackIgnore: true */ folder)) throw new AppBuildError('conflict', `${folder} already exists. Move it, or add ${entry.name} by hand.`);
    // The new version is here and checked: whatever it replaces can go now (moveRenamed).
    await ready?.();
    fs.renameSync(/* turbopackIgnore: true */ staging, /* turbopackIgnore: true */ folder);
  } catch (error) {
    fs.rmSync(/* turbopackIgnore: true */ staging, { recursive: true, force: true });
    throw error;
  }
  // Its version is recorded once the install is running it (builder.ts, recordCatalogVersion).
  const source = createAppSource({ name: entry.name, folder, gitUrl: entry.git, createdByRi: true, catalogId: entry.id });
  const job = await installApp(source.id, request, returnTo);
  return { source, job };
}

export type CatalogUpdate =
  /** Already at the catalog's version, or the running app already includes it. */
  | { mode: 'current'; version: string }
  /** The catalog renamed the app: the new one is added and installing, with the old one's data. */
  | { mode: 'moved'; version: string; job: AppJob; source: AppSourceRecord }
  /**
   * The kit switches to the new version: straight to it when the person never changed the app, or to
   * Ri's merge of it with their changes when the two don't conflict.
   */
  | { mode: 'switch'; version: string; job: AppJob }
  /**
   * The update conflicts with the person's changes: a change is open, the builder merges it there,
   * and Ri applies it once the builder's turn finishes with the merge committed (update-apply.ts).
   */
  | { mode: 'merge'; version: string; commit: string; source: AppSourceRecord; message: string };

/** What the builder is asked to do when the update conflicts with the person's own changes. */
export function mergeRequest(entry: Pick<CatalogEntry, 'name' | 'version'>, commit: string, previous: string | null): string {
  return [
    `${entry.name} has an update in Ri's catalog: ${entry.version}${previous ? `, after ${previous}` : ''}. It conflicts with changes of the person's own, so merge it into this change.`,
    `It's already fetched. Run git merge ${commit} here. Keep both the person's changes and the update. Where they conflict, keep what the person meant and take everything else from the update.`,
    "Then run the checks and commit the merge. The person already asked for this update, so Ri applies it as soon as you finish, through the kit's checks. Don't install or switch it yourself. Tell me what changed and anything you had to decide.",
  ].join('\n\n');
}

/**
 * Merge the update into the change's working copy. The commit it made, or null when it conflicts,
 * in which case the working copy is left as it was.
 */
async function mergeUpdate(change: AppSourceRecord, entry: Pick<CatalogEntry, 'name' | 'version'>, commit: string, tools: Tools): Promise<string | null> {
  const folder = change.changeFolder!;
  await ensureCommitIdentity(folder, tools);
  try { await git(folder, ['merge', '--no-edit', '-m', `Merge ${entry.name} ${entry.version} from Ri's catalog`, commit], tools); }
  catch {
    try { await git(folder, ['merge', '--abort'], tools); } catch { /* Nothing to abort. */ }
    return null;
  }
  return (await git(folder, ['rev-parse', 'HEAD'], tools)).stdout.trim();
}

/** Whether `commit` includes `target`. */
async function includes(folder: string, commit: string, target: string, tools: Tools): Promise<boolean> {
  try { await git(folder, ['merge-base', '--is-ancestor', target, commit], tools); return true; } catch { return false; }
}

/** Update an app added from the catalog to the catalog's version. */
export async function updateCatalogApp(sourceId: string, request?: RequestLike, returnTo?: string): Promise<CatalogUpdate> {
  const source = requireFolder(sourceId);
  if (!source.catalogId) throw new AppBuildError('invalid', `${source.name} wasn’t added from Ri’s catalog.`);
  // Renamed, once the catalog lists the new one. Until then it updates under its old id as before.
  const renamed = currentCatalogId(source.catalogId);
  if (renamed !== source.catalogId && await catalogEntry(renamed).catch(() => null)) return moveRenamed(source, renamed, request, returnTo);
  const entry = await requireEntry(source.catalogId);
  if (!source.catalogVersion) throw new AppBuildError('invalid', `${source.name} isn’t installed yet. Install and connect it first.`);
  if (entry.version === source.catalogVersion) return { mode: 'current', version: entry.version };
  if (source.changeFolder) throw new AppBuildError('conflict', 'A change is open. Apply or discard it first, then update.');
  const tools = toolsWithGit();
  const commit = await fetchVersion(source.folder!, entry, tools);
  // Already in what's running, by the kit's own status: just record it.
  const running = await runningCommit(source);
  if (running && await recordCatalogVersion(source, running)) return { mode: 'current', version: entry.version };
  const head = (await git(source.folder!, ['rev-parse', 'HEAD'], tools)).stdout.trim();
  const dirty = (await git(source.folder!, ['status', '--porcelain'], tools)).stdout.trim();
  if (!dirty) {
    // The folder already has the update but it never ran (merged, then not applied, or its checks
    // failed): install the folder's commit through the kit's checks rather than call it current.
    if (head !== source.catalogCommit && await includes(source.folder!, head, commit, tools)) return { mode: 'switch', version: entry.version, job: switchTo(source, head) };
    // The person never changed the app: straight to the new version.
    if (head === source.catalogCommit) return { mode: 'switch', version: entry.version, job: switchTo(source, commit) };
  }
  // The person changed it. The update goes into a change either way, recorded so that once it's
  // merged Ri applies it (update-apply.ts): they already asked. Without conflicts there's nothing for
  // the builder to decide, so Ri merges and the kit's change checks the merge and switches to it.
  const changing = updateAppSource((await startChange(source.id)).id, { changeUpdateCommit: commit })!;
  const merged = await mergeUpdate(changing, entry, commit, tools);
  if (merged) return { mode: 'switch', version: entry.version, job: switchTo(changing, merged) };
  return { mode: 'merge', version: entry.version, commit, source: changing, message: mergeRequest(entry, commit, source.catalogVersion) };
}

/**
 * The catalog renamed an installed app (catalog-renames.ts): add the new one and move the old one's
 * data to it. The new version is cloned and checked first, so a failure there leaves the old app as
 * it was. Then the old app is removed, which uninstalls its service and keeps its folder and data,
 * and the new one installs: the kit moves the data to its new id once the old service is gone (the
 * app's `formerIds`), along with its connection to the person's accounts. Changes the person made to
 * the old app stay in its folder.
 */
async function moveRenamed(source: AppSourceRecord, id: string, request?: RequestLike, returnTo?: string): Promise<CatalogUpdate> {
  const entry = await requireEntry(id);
  if (source.changeFolder) throw new AppBuildError('conflict', 'A change is open. Apply or discard it first, then update.');
  if (adding.has(entry.id)) throw new AppBuildError('conflict', `${entry.name} is already being added.`);
  adding.add(entry.id);
  try {
    const added = await addOnce(entry, request, returnTo, async () => { await removeApp(source.id); });
    return { mode: 'moved', version: entry.version, job: added.job, source: added.source };
  } finally { adding.delete(entry.id); }
}
