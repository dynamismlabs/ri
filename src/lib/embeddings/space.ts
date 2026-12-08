/**
 * The vector space: which model made the vectors in `embeddings_vec`.
 *
 * Vectors from different models can't be compared, and a sqlite-vec table
 * holds one size of vector. So a Home keeps one space at a time, named in
 * `embeddings_space`, and search compares a query's vector only with vectors
 * of the same model. Changing model starts a new, empty space, and the index
 * fills it again in the background (docs/search.md).
 */
import type Database from 'better-sqlite3';

export interface EmbeddingSpace {
  /** The provider's model id, `local:...` or `custom:...`. */
  model: string;
  dimensions: number;
}

export const vecDefinition = (dimensions: number) => `embedding float[${dimensions}] distance_metric=cosine`;

export function readSpace(db: Database.Database): EmbeddingSpace | null {
  const row = db.prepare('SELECT model, dimensions FROM embeddings_space WHERE id = 1').get() as EmbeddingSpace | undefined;
  return row ?? null;
}

/** The vector size `embeddings_vec` was created with, from its definition. */
export function vecDimensions(db: Database.Database): number | null {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'embeddings_vec'").pluck().get() as string | undefined;
  const match = sql?.match(/float\[(\d+)\]/i);
  return match ? Number(match[1]) : null;
}

export function spaceMatches(db: Database.Database, space: EmbeddingSpace): boolean {
  const current = readSpace(db);
  return current?.model === space.model && current.dimensions === space.dimensions && vecDimensions(db) === space.dimensions;
}

/**
 * Start an empty space for `space`, in one transaction: every vector and its
 * record go, and the table is made again at the new size. The records
 * themselves are untouched, and keyword search keeps working throughout.
 * Returns false when the space already matched.
 */
export function resetSpace(db: Database.Database, space: EmbeddingSpace): boolean {
  if (!Number.isInteger(space.dimensions) || space.dimensions < 1 || space.dimensions > 8192) {
    throw new Error(`A vector size of ${space.dimensions} isn't supported`);
  }
  let changed = false;
  db.transaction(() => {
    // Another process may have done it while this one waited for the lock.
    if (spaceMatches(db, space)) return;
    db.exec(`
      DROP TABLE IF EXISTS embeddings_vec;
      CREATE VIRTUAL TABLE embeddings_vec USING vec0(${vecDefinition(space.dimensions)});
      DELETE FROM embeddings;
    `);
    db.prepare(`
      INSERT INTO embeddings_space (id, model, dimensions) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET model = excluded.model, dimensions = excluded.dimensions, updated_at = datetime('now')
    `).run(space.model, space.dimensions);
    changed = true;
  }).immediate();
  return changed;
}
