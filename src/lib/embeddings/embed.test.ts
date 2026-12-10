import { getRawDb } from '@/lib/db';
import * as q from '@/lib/db/queries';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildEmbeddingText, computeContentHash, persistEmbeddingIfCurrent, registerEmbeddingNudge, scheduleEmbedding } from './embed';
import { DEFAULT_LOCAL_DIMENSIONS } from './local/model';

let home: TestHome;
beforeEach(async () => {
  vi.stubEnv('RI_MIRROR_DISABLED', '1');
  home = await createTestHome({ prefix: 'ri-embedding-writes-' });
});
afterEach(async () => {
  registerEmbeddingNudge(undefined);
  await home.cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A new Home's vector table is made at the local model's size. */
function vector(dimension: number) {
  const result = Array<number>(DEFAULT_LOCAL_DIMENSIONS).fill(0);
  result[dimension] = 1;
  return result;
}
function embedding(id: string) {
  return getRawDb().prepare('SELECT id, content_hash, text_content FROM embeddings WHERE entity_id = ?')
    .get(id) as { id: number; content_hash: string; text_content: string } | undefined;
}
function storedVector(id: number) {
  const row = getRawDb().prepare('SELECT embedding FROM embeddings_vec WHERE rowid = ?').get(BigInt(id)) as { embedding: Buffer };
  return Array.from(new Float32Array(row.embedding.buffer, row.embedding.byteOffset, row.embedding.byteLength / 4));
}
const count = (table: string) => getRawDb().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();

it('keeps one record and one vector when two writes for a new record race', () => {
  const task = q.createTask({ title: 'Concurrent', rawInput: 'Concurrent' });
  const text = buildEmbeddingText('task', task);
  expect(persistEmbeddingIfCurrent(getRawDb(), 'task', task.id, text, vector(0))).toBe(true);
  const rowid = embedding(task.id)!.id;
  expect(persistEmbeddingIfCurrent(getRawDb(), 'task', task.id, text, vector(1))).toBe(true);
  expect(embedding(task.id)).toMatchObject({ id: rowid, content_hash: computeContentHash(text) });
  expect(storedVector(rowid)).toEqual(vector(1));
  expect(count('embeddings')).toBe(1);
  expect(count('embeddings_vec')).toBe(1);
});

it('stores nothing for text the record no longer has, or a record that is gone', () => {
  const task = q.createTask({ title: 'Original', rawInput: 'Original' });
  const stale = buildEmbeddingText('task', task);
  q.updateTask(task.id, { title: 'Newest' }, { source: 'human' });
  expect(persistEmbeddingIfCurrent(getRawDb(), 'task', task.id, stale, vector(0))).toBe(false);
  expect(embedding(task.id)).toBeUndefined();
  const gone = q.createTask({ title: 'Deleted', rawInput: 'Deleted' });
  const text = buildEmbeddingText('task', gone);
  q.deleteTask(gone.id);
  expect(persistEmbeddingIfCurrent(getRawDb(), 'task', gone.id, text, vector(0))).toBe(false);
  expect(count('embeddings_vec')).toBe(0);
});

it('rolls back metadata and vector replacement together on a storage failure', () => {
  const task = q.createTask({ title: 'Before', rawInput: 'Before' });
  const db = getRawDb();
  persistEmbeddingIfCurrent(db, 'task', task.id, buildEmbeddingText('task', task), vector(0));
  const before = embedding(task.id)!;
  const updated = q.updateTask(task.id, { title: 'After' }, { source: 'human' })!;
  // A vector of the wrong size: the vector table refuses it.
  expect(() => persistEmbeddingIfCurrent(db, 'task', task.id, buildEmbeddingText('task', updated), [1, 0])).toThrow();
  expect(embedding(task.id)).toEqual(before);
  expect(storedVector(before.id)).toEqual(vector(0));
});

it('uses the same current-content check for note and stream projections', () => {
  const note = q.createNote({ title: 'Note', body: 'Current body' });
  const item = q.createStream({ rawText: 'Current stream' });
  persistEmbeddingIfCurrent(getRawDb(), 'note', note.id, buildEmbeddingText('note', note), vector(0));
  persistEmbeddingIfCurrent(getRawDb(), 'stream', item.id, buildEmbeddingText('stream', item), vector(1));
  expect(embedding(note.id)?.text_content).toBe('Title: Note\nBody: Current body');
  expect(embedding(item.id)?.text_content).toBe('Current stream');
  persistEmbeddingIfCurrent(getRawDb(), 'stream', item.id, 'Stale stream', vector(0));
  expect(storedVector(embedding(item.id)!.id)).toEqual(vector(1));
});

it('tells the search index about saves, and saves never wait on a model', () => {
  // No index in this process (the CLI): a save just saves.
  const before = q.createTask({ title: 'Quiet', rawInput: 'Quiet' });
  expect(q.getTask(before.id)?.title).toBe('Quiet');
  const nudge = vi.fn();
  registerEmbeddingNudge(nudge);
  const task = q.createTask({ title: 'Indexed', rawInput: 'Indexed' });
  q.updateTask(task.id, { title: 'Indexed again' }, { source: 'human' });
  const note = q.createNote({ title: 'Note', body: 'Body' });
  const item = q.createStream({ rawText: 'Captured' });
  expect(nudge.mock.calls).toEqual([['task', task.id], ['task', task.id], ['note', note.id], ['stream', item.id]]);
  scheduleEmbedding('note', 'by-hand');
  expect(nudge).toHaveBeenLastCalledWith('note', 'by-hand');
});
