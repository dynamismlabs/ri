/**
 * Keeps a personal Home's search vectors current, in the background, with
 * nothing for anyone to run (docs/search.md).
 *
 * The Home's server runs it. On start (after a short wait, so startup isn't
 * slowed), every ten minutes, and soon after any save in this process, it:
 *
 * 1. Makes sure the model is there: the local one downloads itself on first
 *    start, and retries later if that fails. Until then search uses keywords.
 * 2. Starts a new vector space when the model changed (`resetSpace`).
 * 3. Finds records with no vector, or saved since their vector was made
 *    (`updated_at` against `embeddings.created_at`), and makes vectors for
 *    those whose text really changed. Saves from the CLI, which runs no
 *    index, are found this way too.
 *
 * Records go one at a time to the local model, so a search waiting for its
 * own query's vector waits for at most one record.
 */
import { assertPersonalCapability, isTeamAuthority } from '@/lib/home/authority';
import { getRawDb } from '@/lib/db';
import { perfScope } from '@/lib/perf/recorder';
import { processState } from '@/lib/process-state';
import {
  computeContentHash, confirmEmbedding, currentText, deleteEmbedding, persistEmbeddingIfCurrent,
  registerEmbeddingNudge, type EntityType,
} from './embed';
import { localModelDownloadAllowed, removeLocalModelsExcept, type LocalModelStatus } from './local/install';
import { LOCAL_MODELS } from './local/model';
import { choiceModelId, localInstaller, resolveProvider, SearchProviderChanged, spaceOf, type EmbeddingProvider, type ProviderResolution } from './provider';
import { readSearchSettings, type SearchChoice, type SearchSettings } from './settings';
import { readSpace, resetSpace, spaceMatches } from './space';

const TABLES: Record<EntityType, string> = { task: 'tasks', note: 'notes', stream: 'stream' };
const START_DELAY_MS = 10_000;
const SWEEP_MS = 10 * 60_000;
const NUDGE_DELAY_MS = 1_500;
/** Waits before trying a failed model download again: five minutes, half an hour, then every two hours. */
const INSTALL_RETRY_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
/** Records per request to another provider. The local model takes one at a time. */
const CUSTOM_BATCH = 16;

interface IndexState {
  started: boolean;
  running?: Promise<void>;
  again: boolean;
  timer?: NodeJS.Timeout;
  timerAt?: number;
  sweep?: NodeJS.Timeout;
  /** Records saved in this process since the last run, checked first. */
  changed: Set<string>;
  /** Records the model failed on, by the text it failed on. Tried again when the text changes. */
  failed: Map<string, string>;
  /** Records left in the run in progress. */
  remaining: number | null;
  lastError?: string;
  installing?: Promise<void>;
  installFailures: number;
  installRetryAt: number;
}

const state = () => processState<IndexState>('search-index', () => ({
  started: false, again: false, changed: new Set(), failed: new Map(), remaining: null, installFailures: 0, installRetryAt: 0,
}));

export interface SearchIndexStatus {
  /** Whether search compares by meaning as well as keywords now. */
  mode: 'meaning' | 'keywords';
  /** What's chosen to index this Home. */
  choice: SearchChoice;
  /** The model's name, for people. */
  label: string;
  /** Why search uses keywords only, or what went wrong last. */
  reason?: string;
  /** The chosen local model's download. */
  install?: LocalModelStatus;
  /** Whether this computer can run local models, and why not. */
  localSupported: boolean;
  localUnavailable?: string;
  /** Records with a vector in the current space. */
  indexed: number;
  /** Records left in the indexing run in progress, or null when none is running. */
  remaining: number | null;
  keys: SearchSettings['keys'];
  custom?: SearchSettings['custom'];
  team?: true;
}

/** Start keeping the index current. The Home's server calls this once, at startup. */
export function startSearchIndex(): void {
  assertPersonalCapability('Search by meaning');
  const s = state();
  if (s.started) return;
  s.started = true;
  registerEmbeddingNudge((entityType, entityId) => {
    s.changed.add(`${entityType}:${entityId}`);
    schedule(NUDGE_DELAY_MS);
  });
  schedule(START_DELAY_MS);
  s.sweep = setInterval(() => schedule(0), SWEEP_MS);
  s.sweep.unref();
}

/** Stop the index (tests, shutdown). Records keep their vectors. */
export function stopSearchIndex(): void {
  const s = state();
  registerEmbeddingNudge(undefined);
  if (s.timer) clearTimeout(s.timer);
  if (s.sweep) clearInterval(s.sweep);
  s.timer = undefined; s.timerAt = undefined; s.sweep = undefined; s.started = false;
}

function schedule(delay: number): void {
  const s = state();
  const at = Date.now() + delay;
  if (s.timer && s.timerAt !== undefined && s.timerAt <= at) return;
  if (s.timer) clearTimeout(s.timer);
  s.timerAt = at;
  s.timer = setTimeout(() => { s.timer = undefined; s.timerAt = undefined; void runSearchIndex(); }, delay);
  s.timer.unref();
}

/**
 * One indexing run now, or the one in progress (then another after it).
 * Settings call it after a change, and tests to run the index directly.
 */
export function runSearchIndex(resolution?: ProviderResolution): Promise<void> {
  const s = state();
  if (s.running) { s.again = true; return s.running; }
  s.running = perfScope('timer:search-index', () => indexOnce(resolution ?? resolveProvider(), !resolution))
    .then(() => { s.lastError = undefined; })
    .catch((error: unknown) => {
      // Stopped because the person switched provider: not an error to show.
      if (error instanceof SearchProviderChanged) return;
      s.lastError = error instanceof Error ? error.message : String(error);
      console.warn('[search] indexing stopped:', s.lastError);
    })
    .finally(() => {
      s.running = undefined;
      s.remaining = null;
      if (s.again) { s.again = false; schedule(0); }
    });
  return s.running;
}

/** Try the model download again now, after a failure. */
export function retryLocalModel(): void {
  const s = state();
  s.installRetryAt = 0;
  s.lastError = undefined;
  schedule(0);
}

/** `fromSettings`: the provider came from the saved choice, so a change to it ends the run. */
async function indexOnce(resolution: ProviderResolution, fromSettings: boolean): Promise<void> {
  if (isTeamAuthority()) return;
  if (!('provider' in resolution)) {
    if (resolution.kind === 'local') ensureLocalModel();
    return;
  }
  const provider = resolution.provider;
  const db = getRawDb();
  const s = state();
  if (resetSpace(db, spaceOf(provider))) {
    s.failed.clear();
    console.log(`[search] indexing records with ${provider.label}`);
  }
  removeOrphans(db);
  const keys = staleRecords(db, s.changed);
  s.remaining = keys.length;
  const batchSize = provider.kind === 'local' ? 1 : CUSTOM_BATCH;
  let failures = 0;
  for (let start = 0; start < keys.length; start += batchSize) {
    // The person chose something else: nothing more goes to this provider.
    // The next run starts on the new choice.
    if (fromSettings && choiceModelId(readSearchSettings().choice) !== provider.model) return;
    const batch = keys.slice(start, start + batchSize).flatMap((key) => prepare(db, key, s.failed));
    if (batch.length) {
      try {
        const vectors = await provider.embed(batch.map((item) => item.text), 'document');
        // The model changed while this batch ran: the next run starts over.
        if (!spaceMatches(db, spaceOf(provider))) return;
        batch.forEach((item, index) => {
          persistEmbeddingIfCurrent(db, item.type, item.id, item.text, vectors[index]);
          s.failed.delete(item.key);
        });
        failures = 0;
      } catch (error) {
        // A service or another provider failing is the provider (down, rate
        // limited, key refused): stop and try every record again later. The
        // local model failing on one record is that record.
        if (provider.kind !== 'local' || ++failures >= 3) throw error;
        for (const item of batch) s.failed.set(item.key, item.hash);
      }
    }
    s.remaining = Math.max(0, keys.length - start - batchSize);
  }
}

interface Pending { key: string; type: EntityType; id: string; text: string; hash: string }

/** What a stale record needs: nothing (vector current), removal (gone or empty), or a new vector. */
function prepare(db: ReturnType<typeof getRawDb>, key: string, failed: Map<string, string>): Pending[] {
  const [type, id] = splitKey(key);
  const text = currentText(db, type, id);
  if (text === undefined || !text.trim()) { deleteEmbedding(type, id, db); return []; }
  const hash = computeContentHash(text);
  const stored = db.prepare('SELECT content_hash FROM embeddings WHERE entity_type = ? AND entity_id = ?').pluck().get(type, id) as string | undefined;
  if (stored === hash) { confirmEmbedding(db, type, id); return []; }
  if (failed.get(key) === hash) return [];
  return [{ key, type, id, text, hash }];
}

function splitKey(key: string): [EntityType, string] {
  const at = key.indexOf(':');
  return [key.slice(0, at) as EntityType, key.slice(at + 1)];
}

/**
 * Records with no vector, or saved since theirs was made or confirmed:
 * what this process saved first, then the newest. `>=` because both times
 * can fall in the same second, and a confirmed vector moves past it.
 */
function staleRecords(db: ReturnType<typeof getRawDb>, changed: Set<string>): string[] {
  const keys = new Set(changed);
  changed.clear();
  const stale = Object.entries(TABLES).map(([type, table]) => `
    SELECT '${type}' AS type, r.id AS id, julianday(r.updated_at) AS saved FROM ${table} r
    LEFT JOIN embeddings e ON e.entity_type = '${type}' AND e.entity_id = r.id
    WHERE e.id IS NULL OR julianday(r.updated_at) >= julianday(e.created_at)`).join(' UNION ALL ');
  const rows = db.prepare(`${stale} ORDER BY saved DESC`).all() as Array<{ type: EntityType; id: string }>;
  for (const row of rows) keys.add(`${row.type}:${row.id}`);
  return [...keys];
}

/** Vectors whose record was deleted another way than the query layer (which removes them itself). */
function removeOrphans(db: ReturnType<typeof getRawDb>): void {
  const orphaned = Object.entries(TABLES)
    .map(([type, table]) => `(e.entity_type = '${type}' AND NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id = e.entity_id))`)
    .join(' OR ');
  db.transaction(() => {
    const ids = db.prepare(`SELECT e.id FROM embeddings e WHERE ${orphaned}`).pluck().all() as number[];
    for (const id of ids) {
      db.prepare('DELETE FROM embeddings_vec WHERE rowid = ?').run(BigInt(id));
      db.prepare('DELETE FROM embeddings WHERE id = ?').run(id);
    }
  }).immediate();
}

/**
 * Start the chosen local model's download unless it's there, running, or
 * waiting to retry. Once it's in, models chosen before it are removed.
 */
function ensureLocalModel(): void {
  const s = state();
  const choice = readSearchSettings().choice;
  if (choice.kind !== 'local') return;
  const model = LOCAL_MODELS[choice.model];
  const installer = localInstaller(model);
  const phase = installer.status().phase;
  if (phase === 'unsupported' || phase === 'installed' || s.installing || Date.now() < s.installRetryAt || !localModelDownloadAllowed()) return;
  s.installing = installer.install().then(
    async () => {
      s.installFailures = 0;
      await removeLocalModelsExcept(model).catch((error: unknown) => console.warn('[search] couldn’t remove an earlier model:', error));
      schedule(0);
    },
    (error: unknown) => {
      s.installRetryAt = Date.now() + INSTALL_RETRY_MS[Math.min(s.installFailures, INSTALL_RETRY_MS.length - 1)];
      s.installFailures++;
      console.warn('[search] model download failed, trying again later:', error instanceof Error ? error.message : error);
    },
  ).finally(() => { s.installing = undefined; });
}

export function searchIndexStatus(): SearchIndexStatus {
  const settings = readSearchSettings();
  const { choice } = settings;
  const platform = localInstaller(LOCAL_MODELS.embeddinggemma).status();
  const local = {
    localSupported: platform.phase !== 'unsupported',
    ...(platform.unavailable ? { localUnavailable: platform.unavailable } : {}),
  };
  const shared = { choice, keys: settings.keys, ...(settings.custom ? { custom: settings.custom } : {}), ...local };
  if (isTeamAuthority()) return { ...shared, mode: 'keywords', label: 'Keywords', reason: 'A team searches by keyword.', indexed: 0, remaining: null, team: true };
  const s = state();
  const db = getRawDb();
  const resolution = resolveProvider(choice);
  const install = choice.kind === 'local' ? { install: localInstaller(LOCAL_MODELS[choice.model]).status() } : {};
  const label = choice.kind === 'local' ? LOCAL_MODELS[choice.model].label : choice.model;
  if (!('provider' in resolution)) {
    return { ...shared, mode: 'keywords', label, reason: resolution.unavailable, ...install, indexed: 0, remaining: null };
  }
  const provider: EmbeddingProvider = resolution.provider;
  const ready = spaceMatches(db, spaceOf(provider));
  const indexed = ready && readSpace(db) ? db.prepare('SELECT COUNT(*) FROM embeddings').pluck().get() as number : 0;
  const reason = s.lastError ?? (ready ? undefined : 'Getting the index ready.');
  return {
    ...shared,
    mode: ready ? 'meaning' : 'keywords',
    label: provider.label,
    ...(reason ? { reason } : {}),
    ...install,
    indexed,
    remaining: s.remaining,
  };
}
