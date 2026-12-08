import { getRawDb } from '@/lib/db';
import { assertPersonalCapability, isTeamAuthority } from '@/lib/home/authority';
import { resolveProvider, SearchByMeaningUnavailable, spaceOf } from './provider';
import { spaceMatches } from './space';
import { toFtsMatchQuery, normalizeFtsRank } from './fts-query';
import type { NoteKind } from '@/db/types';

export { toFtsMatchQuery, normalizeFtsRank };

/**
 * Narrow a search to one kind of record. `noteKind` keeps notes of that stored
 * kind (docs/homes-spec.md §9.7), never by title, and `note` includes notes from
 * before kinds existed. It implies `entityType: 'note'`.
 */
export interface SearchKindFilter {
  /** Tasks, notes or stream items only, so a narrowed search fills its limit with them. */
  entityType?: SearchHit['entityType'];
  noteKind?: NoteKind;
  /** Outside content clients search tasks and notes, never the private capture stream. */
  includeStream?: boolean;
}

/** Whether a search narrowed this way reads this kind of record. */
function searches(type: SearchHit['entityType'], { entityType, noteKind, includeStream = true }: SearchKindFilter): boolean {
  if (noteKind) return type === 'note';
  if (entityType) return type === entityType && (type !== 'stream' || includeStream);
  return type !== 'stream' || includeStream;
}

function noteKindSql(kind: NoteKind, alias = 'n'): string {
  return kind === 'decision' ? `${alias}.kind = 'decision'` : `(${alias}.kind = 'note' OR ${alias}.kind IS NULL)`;
}

export interface SearchHit {
  entityType: 'task' | 'note' | 'stream';
  entityId: string;
  score: number;
}

/**
 * Vector similarity search using sqlite-vec.
 * Returns results sorted by cosine similarity descending.
 *
 * The query's vector comes from the same model as the stored ones, or there's
 * no vector search: `SearchByMeaningUnavailable` while the model downloads,
 * on a computer that can't run it, or while the index starts over for a new
 * model. Keyword search covers those times (docs/search.md).
 */
export async function vectorSearch(query: string, limit = 20, filter: SearchKindFilter = {}): Promise<SearchHit[]> {
  assertPersonalCapability('Search by meaning');
  const resolution = resolveProvider();
  if (!('provider' in resolution)) throw new SearchByMeaningUnavailable(resolution.unavailable);
  const db = getRawDb();
  if (!spaceMatches(db, spaceOf(resolution.provider))) throw new SearchByMeaningUnavailable('The search index is getting ready.');
  const [queryEmbedding] = await resolution.provider.embed([query], 'query');
  const { noteKind, entityType } = filter;
  const onlyType = noteKind ? 'note' : entityType;
  if (onlyType) {
    if (!searches(onlyType, filter)) return [];
    // Nearest neighbours can't filter inside the vector index: look further,
    // then keep the records of this type (and notes of this kind).
    const rows = db
      .prepare(
        `WITH nearest AS (
           SELECT rowid, distance FROM embeddings_vec WHERE embedding MATCH ? AND k = ?
         )
         SELECT e.entity_id AS entityId, nearest.distance
         FROM nearest
         JOIN embeddings e ON e.id = nearest.rowid
         ${noteKind ? 'JOIN notes n ON n.id = e.entity_id' : ''}
         WHERE e.entity_type = ?${noteKind ? ` AND ${noteKindSql(noteKind)}` : ''}
         ORDER BY nearest.distance
         LIMIT ?`,
      )
      .all(queryEmbedding, limit * 4, onlyType, limit) as Array<{ entityId: string; distance: number }>;
    return rows.map((r) => ({ entityType: onlyType, entityId: r.entityId, score: 1 - r.distance }));
  }

  const rows = db
    .prepare(
      `WITH nearest AS (
         SELECT rowid, distance
         FROM embeddings_vec
         WHERE embedding MATCH ?
           AND k = ?
       )
       SELECT e.entity_type AS entityType, e.entity_id AS entityId, nearest.distance
       FROM nearest
       JOIN embeddings e ON e.id = nearest.rowid
       ORDER BY nearest.distance`,
    )
    .all(queryEmbedding, limit) as Array<{
    entityType: 'task' | 'note' | 'stream';
    entityId: string;
    distance: number;
  }>;

  return rows.filter((r) => searches(r.entityType, filter)).map((r) => ({
    entityType: r.entityType,
    entityId: r.entityId,
    score: 1 - r.distance, // cosine similarity = 1 - cosine distance
  }));
}

/**
 * BM25 keyword search across all FTS tables.
 * Normalizes scores to 0-1 range.
 */
export function ftsSearch(query: string, limit = 20, filter: SearchKindFilter = {}): SearchHit[] {
  const { noteKind } = filter;
  const db = getRawDb();
  // Escape FTS5 special chars and add prefix matching
  const searchTerm = toFtsMatchQuery(query);

  const hits: SearchHit[] = [];

  // Tasks FTS
  if (searches('task', filter)) try {
    const taskRows = db
      .prepare(
        `SELECT t.id, rank
         FROM tasks_fts
         JOIN tasks t ON t.rowid = tasks_fts.rowid
         WHERE tasks_fts MATCH ?
         ORDER BY rank
         LIMIT ?`,
      )
      .all(searchTerm, limit) as Array<{ id: string; rank: number }>;

    for (const r of taskRows) {
      hits.push({
        entityType: 'task',
        entityId: r.id,
        score: normalizeFtsRank(r.rank),
      });
    }
  } catch {
    /* FTS query may fail on unusual input */
  }

  // Notes FTS
  if (searches('note', filter)) try {
    const noteRows = db
      .prepare(
        `SELECT n.id, rank
         FROM notes_fts
         JOIN notes n ON n.rowid = notes_fts.rowid
         WHERE notes_fts MATCH ?${noteKind ? ` AND ${noteKindSql(noteKind)}` : ''}
         ORDER BY rank
         LIMIT ?`,
      )
      .all(searchTerm, limit) as Array<{ id: string; rank: number }>;

    for (const r of noteRows) {
      hits.push({
        entityType: 'note',
        entityId: r.id,
        score: normalizeFtsRank(r.rank),
      });
    }
  } catch {
    /* FTS query may fail on unusual input */
  }

  // Stream FTS
  if (searches('stream', filter)) try {
    const streamRows = db
      .prepare(
        `SELECT s.id, rank
         FROM stream_fts
         JOIN stream s ON s.rowid = stream_fts.rowid
         WHERE stream_fts MATCH ?
         ORDER BY rank
         LIMIT ?`,
      )
      .all(searchTerm, limit) as Array<{ id: string; rank: number }>;

    for (const r of streamRows) {
      hits.push({
        entityType: 'stream',
        entityId: r.id,
        score: normalizeFtsRank(r.rank),
      });
    }
  } catch {
    /* FTS query may fail on unusual input */
  }

  // Sort merged cross-table results by score descending, then cap
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Reciprocal-rank fusion's constant: how much the top few ranks count over the rest. */
const RRF_K = 60;

/**
 * Hybrid search: meaning (vectors) and keywords (BM25), merged by rank.
 *
 * Each list ranks its hits, and a hit scores 1 / (60 + rank) in each list it
 * appears in (reciprocal-rank fusion). Ranks, not raw scores, because cosine
 * similarity and BM25 aren't on the same scale, so no fixed weighting between
 * them holds up. A record both lists find ranks above one only one finds.
 * Scores are scaled so a record first in every list used scores 1.
 *
 * Search by keyword alone when meaning isn't available (a team, the model
 * still downloading, an Intel Mac), with the same scale.
 */
export async function hybridSearch(
  query: string,
  { limit = 20, ...filter }: { limit?: number } & SearchKindFilter = {},
): Promise<SearchHit[]> {
  // A team space searches by keyword only: it runs no AI (docs/homes-spec.md §9.2).
  if (isTeamAuthority()) return fuseByRank([ftsSearch(query, limit, filter)], limit);
  const [vecResults, ftsResults] = await Promise.all([
    vectorSearch(query, limit * 2, filter).catch((err) => {
      if (!(err instanceof SearchByMeaningUnavailable)) {
        // A real failure, not the expected keyword-only times. Keep it visible.
        console.warn('[search] vector search failed, using keywords:', err instanceof Error ? err.message : err);
      }
      return null;
    }),
    Promise.resolve(ftsSearch(query, limit * 2, filter)),
  ]);
  return fuseByRank(vecResults ? [vecResults, ftsResults] : [ftsResults], limit);
}

/** Merge ranked lists by reciprocal rank, scaled to 0..1. */
export function fuseByRank(lists: SearchHit[][], limit: number): SearchHit[] {
  const merged = new Map<string, SearchHit>();
  const best = lists.length / (RRF_K + 1);
  for (const list of lists) {
    list.forEach((hit, index) => {
      const key = `${hit.entityType}:${hit.entityId}`;
      const score = 1 / (RRF_K + index + 1) / best;
      const existing = merged.get(key);
      if (existing) existing.score += score;
      else merged.set(key, { entityType: hit.entityType, entityId: hit.entityId, score });
    });
  }
  return Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ─── Entity hydration ────────────────────────────────────────────

/** A SearchHit hydrated with the entity's display fields. */
export interface SearchHitWithEntity extends Record<string, unknown> {
  type: SearchHit['entityType'];
  score: number;
  id: string;
}

const SNIPPET_MAX = 500;

function truncate(value: unknown): unknown {
  return typeof value === 'string' && value.length > SNIPPET_MAX
    ? value.slice(0, SNIPPET_MAX) + '...'
    : value;
}

/**
 * Hybrid search + entity hydration. The single implementation behind the
 * chat agent's `searchKnowledgeBase` tool, Ri's `search`
 * action, and deck generation's context-gathering tool — keeps the
 * per-entity column selection and snippet truncation in one place.
 *
 * Hits whose row has since been deleted are dropped (embeddings can lag
 * a hard delete).
 */
export async function hybridSearchWithEntities(
  query: string,
  { limit = 10, ...filter }: { limit?: number } & SearchKindFilter = {},
): Promise<SearchHitWithEntity[]> {
  const hits = await hybridSearch(query, { limit, ...filter });
  const db = getRawDb();

  return hits
    .map((hit) => {
      let entity: Record<string, unknown> | undefined;

      if (hit.entityType === 'task') {
        entity = db
          .prepare(
            'SELECT id, title, description, status, area_id AS areaId, hard_deadline AS hardDeadline, user_context AS userContext, body FROM tasks WHERE id = ?',
          )
          .get(hit.entityId) as Record<string, unknown> | undefined;
        if (entity) entity.body = truncate(entity.body);
      } else if (hit.entityType === 'note') {
        entity = db
          .prepare("SELECT id, title, body, COALESCE(kind, 'note') AS kind, area_id AS areaId, task_id AS taskId FROM notes WHERE id = ?")
          .get(hit.entityId) as Record<string, unknown> | undefined;
        if (entity) entity.body = truncate(entity.body);
      } else if (hit.entityType === 'stream') {
        entity = db
          .prepare('SELECT id, raw_text AS rawText, created_at AS createdAt, source FROM stream WHERE id = ?')
          .get(hit.entityId) as Record<string, unknown> | undefined;
        if (entity) entity.rawText = truncate(entity.rawText);
      }

      if (!entity) return null;
      return { type: hit.entityType, score: hit.score, ...entity } as SearchHitWithEntity;
    })
    .filter((e): e is SearchHitWithEntity => e !== null);
}
