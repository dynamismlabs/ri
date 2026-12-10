/**
 * Records' search vectors: the text each one is indexed by, and storing and
 * removing its vector. Saves never wait on a model. The query layer tells the
 * search index which record changed (`scheduleEmbedding`), and the index makes
 * the vector in the background (src/lib/embeddings/indexer.ts, docs/search.md).
 */
import { createHash } from 'crypto';
import { getRawDb } from '@/lib/db';
import { processState } from '@/lib/process-state';
import type { TaskRecord, NoteRecord, StreamRecord } from '@/db/types';

export type EntityType = 'task' | 'note' | 'stream';
type EmbeddingTask = Pick<TaskRecord, 'title' | 'description' | 'outcome' | 'body' | 'userContext'>;
type EmbeddingNote = Pick<NoteRecord, 'title' | 'body'>;
type EmbeddingStream = Pick<StreamRecord, 'rawText'>;

export function computeContentHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function buildEmbeddingText(
  entityType: EntityType,
  entity: EmbeddingTask | EmbeddingNote | EmbeddingStream,
): string {
  const labeled = (pairs: [string, string | null | undefined][]) =>
    pairs
      .filter((p): p is [string, string] => Boolean(p[1]))
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n');

  switch (entityType) {
    case 'task': {
      const t = entity as EmbeddingTask;
      return labeled([
        ['Title', t.title],
        ['Description', t.description],
        ['Outcome', t.outcome],
        ['Body', t.body],
        ['Context', t.userContext],
      ]);
    }
    case 'note': {
      const n = entity as EmbeddingNote;
      return labeled([
        ['Title', n.title],
        ['Body', n.body],
      ]);
    }
    case 'stream': {
      const s = entity as EmbeddingStream;
      return s.rawText;
    }
  }
}

type Nudge = (entityType: EntityType, entityId: string) => void;
const nudges = () => processState<{ nudge?: Nudge }>('search-index.nudge', () => ({}));

/**
 * A record's indexed text may have changed: the search index re-checks it
 * soon. Only the Home's server runs the index. Elsewhere (the CLI) this does
 * nothing, and the server's next sweep finds the change by `updated_at`.
 */
export function scheduleEmbedding(entityType: EntityType, entityId: string): void {
  nudges().nudge?.(entityType, entityId);
}

/** The search index, when it starts in this process, takes the changes. */
export function registerEmbeddingNudge(nudge: Nudge | undefined): void {
  nudges().nudge = nudge;
}

/** The record's indexed text as it is now, or undefined when the record is gone. */
export function currentText(db: ReturnType<typeof getRawDb>, entityType: EntityType, entityId: string): string | undefined {
  switch (entityType) {
    case 'task': {
      const row = db.prepare('SELECT title, description, outcome, body, user_context AS userContext FROM tasks WHERE id = ?')
        .get(entityId) as EmbeddingTask | undefined;
      return row ? buildEmbeddingText('task', row) : undefined;
    }
    case 'note': {
      const row = db.prepare('SELECT title, body FROM notes WHERE id = ?').get(entityId) as EmbeddingNote | undefined;
      return row ? buildEmbeddingText('note', row) : undefined;
    }
    case 'stream': {
      const row = db.prepare('SELECT raw_text AS rawText FROM stream WHERE id = ?').get(entityId) as EmbeddingStream | undefined;
      return row ? buildEmbeddingText('stream', row) : undefined;
    }
  }
}

/** The entity can change or disappear while the provider is generating.
 * Validate its current text under the write lock and commit metadata/vector
 * together. The unique-key upsert also handles concurrent first writes. */
export function persistEmbeddingIfCurrent(
  db: ReturnType<typeof getRawDb>, entityType: EntityType, entityId: string,
  textContent: string, vector: ArrayLike<number>,
): boolean {
  let stored = false;
  db.transaction(() => {
    if (currentText(db, entityType, entityId) !== textContent) return;
    const row = db.prepare(`
      INSERT INTO embeddings (entity_type, entity_id, content_hash, text_content)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(entity_type, entity_id) DO UPDATE SET
        content_hash = excluded.content_hash, text_content = excluded.text_content,
        created_at = datetime('now')
      RETURNING id
    `).get(entityType, entityId, computeContentHash(textContent), textContent) as { id: number };
    // vec0 does not support UPDATE. The transaction keeps replacement atomic.
    db.prepare('DELETE FROM embeddings_vec WHERE rowid = ?').run(BigInt(row.id));
    db.prepare('INSERT INTO embeddings_vec (rowid, embedding) VALUES (?, ?)').run(BigInt(row.id), Float32Array.from(vector));
    stored = true;
  }).immediate();
  return stored;
}

/** The stored vector still matches the record's text: it isn't stale even though the record was saved since. */
export function confirmEmbedding(db: ReturnType<typeof getRawDb>, entityType: EntityType, entityId: string): void {
  db.prepare("UPDATE embeddings SET created_at = datetime('now') WHERE entity_type = ? AND entity_id = ?").run(entityType, entityId);
}

export function deleteEmbedding(
  entityType: EntityType,
  entityId: string,
  db: ReturnType<typeof getRawDb> = getRawDb(),
): void {
  db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM embeddings WHERE entity_type = ? AND entity_id = ?')
      .get(entityType, entityId) as { id: number } | undefined;
    if (!existing) return;
    db.prepare('DELETE FROM embeddings_vec WHERE rowid = ?').run(BigInt(existing.id));
    db.prepare('DELETE FROM embeddings WHERE id = ?').run(existing.id);
  }).immediate();
}
