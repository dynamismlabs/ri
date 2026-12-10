import { getRawDb } from '@/lib/db';
import * as q from '@/lib/db/queries';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEmbeddingText, computeContentHash } from './embed';
import { runSearchIndex, searchIndexStatus, stopSearchIndex } from './indexer';
import type { EmbeddingProvider } from './provider';
import { readSpace, vecDimensions } from './space';

let home: TestHome;
beforeEach(async () => {
  vi.stubEnv('RI_MIRROR_DISABLED', '1');
  vi.stubEnv('RI_SEARCH_MODEL_DOWNLOAD', 'off');
  home = await createTestHome({ prefix: 'ri-search-index-' });
});
afterEach(async () => {
  stopSearchIndex();
  await home.cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A stand-in model: each text's vector comes from its hash, so equal text, equal vector. */
function provider(options: { model?: string; dimensions?: number; kind?: EmbeddingProvider['kind']; embed?: EmbeddingProvider['embed'] } = {}) {
  const dimensions = options.dimensions ?? 4;
  const embed = vi.fn(options.embed ?? (async (texts: string[]) => texts.map((text) => vectorFor(text, dimensions))));
  const value: EmbeddingProvider = { kind: options.kind ?? 'local', model: options.model ?? 'test:model-a', dimensions, label: 'Test model', embed };
  return { provider: value, embed };
}
function vectorFor(text: string, dimensions: number): Float32Array {
  const hash = computeContentHash(text);
  const vector = Float32Array.from({ length: dimensions }, (_, index) => parseInt(hash.slice(index * 2, index * 2 + 2), 16) + 1);
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const rows = () => getRawDb().prepare('SELECT entity_type, entity_id, text_content FROM embeddings ORDER BY entity_type, entity_id').all() as Array<{ entity_type: string; entity_id: string; text_content: string }>;
const vectors = () => getRawDb().prepare('SELECT COUNT(*) FROM embeddings_vec').pluck().get() as number;
/** Make a record look saved before its vector was made, as if it were a second later. */
const ageVectors = () => getRawDb().prepare("UPDATE embeddings SET created_at = datetime('now', '-1 minute')").run();

describe('the search index', () => {
  it('indexes every record without a vector, then only what really changed', async () => {
    const task = q.createTask({ title: 'Plan the offsite', rawInput: 'Plan the offsite' });
    const note = q.createNote({ title: 'Venue ideas', body: 'Lake house' });
    const item = q.createStream({ rawText: 'call the caterer' });
    const { provider: model, embed } = provider();
    await runSearchIndex({ provider: model });
    expect(rows().map((row) => row.entity_id).sort()).toEqual([task.id, note.id, item.id].sort());
    expect(vectors()).toBe(3);
    expect(embed).toHaveBeenCalledTimes(3);
    expect(embed).toHaveBeenCalledWith([buildEmbeddingText('task', task)], 'document');

    embed.mockClear();
    await runSearchIndex({ provider: model });
    expect(embed).not.toHaveBeenCalled();

    ageVectors();
    q.updateTask(task.id, { title: 'Plan the spring offsite' }, { source: 'human' });
    // A save that leaves the indexed text alone is confirmed, not embedded again.
    q.updateNote(note.id, { status: 'archived' }, { source: 'human' });
    await runSearchIndex({ provider: model });
    expect(embed).toHaveBeenCalledTimes(1);
    expect(rows().find((row) => row.entity_id === task.id)?.text_content).toContain('spring offsite');
    expect(vectors()).toBe(3);
  });

  it('finds a save made by another process from its updated_at', async () => {
    const task = q.createTask({ title: 'Original', rawInput: 'Original' });
    const { provider: model, embed } = provider();
    await runSearchIndex({ provider: model });
    ageVectors();
    // The CLI writes the database directly and runs no index.
    getRawDb().prepare("UPDATE tasks SET title = 'Changed elsewhere', updated_at = datetime('now') WHERE id = ?").run(task.id);
    embed.mockClear();
    await runSearchIndex({ provider: model });
    expect(embed).toHaveBeenCalledTimes(1);
    expect(rows()[0].text_content).toContain('Changed elsewhere');
  });

  it('starts a new space when the model changes, and indexes everything again', async () => {
    q.createTask({ title: 'One', rawInput: 'One' });
    q.createNote({ title: 'Two', body: 'Two' });
    await runSearchIndex({ provider: provider({ model: 'test:model-a', dimensions: 4 }).provider });
    expect(readSpace(getRawDb())).toEqual({ model: 'test:model-a', dimensions: 4 });
    const next = provider({ model: 'test:model-b', dimensions: 6 });
    await runSearchIndex({ provider: next.provider });
    expect(readSpace(getRawDb())).toEqual({ model: 'test:model-b', dimensions: 6 });
    expect(vecDimensions(getRawDb())).toBe(6);
    expect(next.embed).toHaveBeenCalledTimes(2);
    expect(vectors()).toBe(2);
  });

  it('replaces a Home’s OpenAI vectors from before it recorded their model', async () => {
    // Homes indexed with OpenAI before this change hold 1536-wide vectors and
    // no record of which model made them.
    const task = q.createTask({ title: 'Book the dentist', rawInput: 'Book the dentist' });
    q.createNote({ title: 'Trip ideas', body: 'Lisbon in spring' });
    await runSearchIndex({ provider: provider({ model: 'text-embedding-3-small', dimensions: 1536 }).provider });
    getRawDb().prepare('DELETE FROM embeddings_space').run();
    expect(vectors()).toBe(2);
    // Saved after the key went away, so it never got a vector.
    getRawDb().prepare('DELETE FROM embeddings WHERE entity_id = ?').run(task.id);
    const local = provider({ model: 'local:embeddinggemma-300m-q4@5090578', dimensions: 768 });
    await runSearchIndex({ provider: local.provider });
    expect(readSpace(getRawDb())).toEqual({ model: 'local:embeddinggemma-300m-q4@5090578', dimensions: 768 });
    expect(vecDimensions(getRawDb())).toBe(768);
    expect(local.embed).toHaveBeenCalledTimes(2);
    expect(rows().map((row) => row.entity_type)).toEqual(['note', 'task']);
    expect(vectors()).toBe(2);
  });

  it('keeps the newer text when a record changes while its vector is being made', async () => {
    const task = q.createTask({ title: 'Older', rawInput: 'Older' });
    const pending = deferred<Float32Array[]>();
    const { provider: model, embed } = provider({ embed: () => pending.promise });
    const run = runSearchIndex({ provider: model });
    await vi.waitFor(() => expect(embed).toHaveBeenCalledOnce());
    q.updateTask(task.id, { title: 'Newer' }, { source: 'human' });
    pending.resolve([vectorFor('Older', 4)]);
    await run;
    expect(rows()).toEqual([]);
    embed.mockImplementation(async (texts) => texts.map((text) => vectorFor(text, 4)));
    await runSearchIndex({ provider: model });
    expect(rows()[0].text_content).toContain('Newer');
  });

  it('does not bring back a vector for a record deleted while it was being made', async () => {
    const task = q.createTask({ title: 'Doomed', rawInput: 'Doomed' });
    const pending = deferred<Float32Array[]>();
    const { provider: model, embed } = provider({ embed: () => pending.promise });
    const run = runSearchIndex({ provider: model });
    await vi.waitFor(() => expect(embed).toHaveBeenCalledOnce());
    q.deleteTask(task.id);
    pending.resolve([vectorFor('Doomed', 4)]);
    await run;
    expect(rows()).toEqual([]);
    expect(vectors()).toBe(0);
  });

  it('removes the vector of a record emptied or deleted without the query layer', async () => {
    const note = q.createNote({ title: 'Draft', body: 'Something' });
    const task = q.createTask({ title: 'Gone soon', rawInput: 'Gone soon' });
    const { provider: model } = provider();
    await runSearchIndex({ provider: model });
    ageVectors();
    q.updateNote(note.id, { title: '', body: '' }, { source: 'human' });
    getRawDb().prepare('DELETE FROM tasks WHERE id = ?').run(task.id);
    await runSearchIndex({ provider: model });
    expect(rows()).toEqual([]);
    expect(vectors()).toBe(0);
  });

  it('skips a record the local model fails on until its text changes', async () => {
    const bad = q.createTask({ title: 'Breaks the model', rawInput: 'Breaks the model' });
    const good = q.createTask({ title: 'Fine', rawInput: 'Fine' });
    const { provider: model, embed } = provider({
      embed: async (texts) => {
        if (texts[0].includes('Breaks')) throw new Error('cannot embed this');
        return texts.map((text) => vectorFor(text, 4));
      },
    });
    await runSearchIndex({ provider: model });
    expect(rows().map((row) => row.entity_id)).toEqual([good.id]);
    embed.mockClear();
    await runSearchIndex({ provider: model });
    expect(embed).not.toHaveBeenCalled();
    q.updateTask(bad.id, { title: 'Now fine' }, { source: 'human' });
    await runSearchIndex({ provider: model });
    expect(rows().map((row) => row.entity_id).sort()).toEqual([bad.id, good.id].sort());
  });

  it('stops at another provider’s failure and indexes the rest on the next run', async () => {
    q.createTask({ title: 'First', rawInput: 'First' });
    q.createTask({ title: 'Second', rawInput: 'Second' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = provider({ kind: 'custom', embed: async () => { throw new Error('The provider didn’t accept the API key.'); } });
    await runSearchIndex({ provider: failing.provider });
    expect(failing.embed).toHaveBeenCalledOnce();
    expect(rows()).toEqual([]);
    expect(warn).toHaveBeenCalledWith('[search] indexing stopped:', 'The provider didn’t accept the API key.');
    const working = provider({ kind: 'custom' });
    await runSearchIndex({ provider: working.provider });
    expect(working.embed).toHaveBeenCalledOnce();
    expect(rows()).toHaveLength(2);
  });

  it('stops at a service’s temporary failure and indexes every record on the next run', async () => {
    q.createTask({ title: 'First', rawInput: 'First' });
    q.createTask({ title: 'Second', rawInput: 'Second' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const limited = provider({ kind: 'service', embed: async () => { throw new Error('The provider answered 429: rate limited.'); } });
    await runSearchIndex({ provider: limited.provider });
    expect(rows()).toEqual([]);
    expect(warn).toHaveBeenCalledWith('[search] indexing stopped:', 'The provider answered 429: rate limited.');
    // Nothing was set aside as a record the model can't read.
    const working = provider({ kind: 'service' });
    await runSearchIndex({ provider: working.provider });
    expect(rows()).toHaveLength(2);
  });

  it('says why search uses keywords while the local model isn’t there', () => {
    const status = searchIndexStatus();
    expect(status).toMatchObject({ mode: 'keywords', choice: { kind: 'local', model: 'embeddinggemma' }, label: 'EmbeddingGemma 300M', indexed: 0, remaining: null, localSupported: process.platform !== 'darwin' || process.arch !== 'x64' });
    expect(status.reason).toMatch(/turned off here|downloading|can’t run/);
  });
});
