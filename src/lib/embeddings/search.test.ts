import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAsServer } from '@/test/fixtures/home';

const mocks = vi.hoisted(() => ({
  embed: vi.fn(),
  resolution: null as null | { provider: unknown } | { kind: 'local'; unavailable: string },
}));

// A stand-in model of 4-number vectors, its space set up by each test.
vi.mock('./provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./provider')>();
  return {
    ...actual,
    resolveProvider: () => mocks.resolution ?? { provider: { kind: 'local', model: 'test:model', dimensions: 4, label: 'Test', embed: mocks.embed } },
  };
});

const ENV_KEYS = ['RI_ROOT', 'RI_DB_PATH', 'RI_MIRROR_DISABLED'] as const;

function unitVector(dimension: number): Float32Array {
  const vector = new Float32Array(4);
  vector[dimension] = 1;
  return vector;
}

describe('vector search', () => {
  let root: string;
  let savedEnv: Record<(typeof ENV_KEYS)[number], string | undefined>;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-vector-search-'));
    savedEnv = {
      RI_ROOT: process.env.RI_ROOT,
      RI_DB_PATH: process.env.RI_DB_PATH,
      RI_MIRROR_DISABLED: process.env.RI_MIRROR_DISABLED,
    };
    process.env.RI_ROOT = path.join(root, 'ri-root');
    process.env.RI_DB_PATH = path.join(root, 'ri.db');
    process.env.RI_MIRROR_DISABLED = '1';
    mocks.embed.mockReset();
    mocks.resolution = null;
    vi.resetModules();
  });

  afterEach(async () => {
    const { resetDb } = await import('@/lib/db');
    resetDb();
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
    vi.resetModules();
  });

  async function insertEmbedding(
    entityType: 'task' | 'note' | 'stream',
    entityId: string,
    vector: Float32Array,
  ): Promise<number> {
    const { getRawDb } = await import('@/lib/db');
    const db = getRawDb();
    const { resetSpace } = await import('./space');
    resetSpace(db, { model: 'test:model', dimensions: 4 });
    const result = db
      .prepare(
        `INSERT INTO embeddings(entity_type, entity_id, content_hash, text_content)
         VALUES (?, ?, ?, ?)`,
      )
      .run(entityType, entityId, `hash-${entityId}`, `content-${entityId}`);
    const rowid = Number(result.lastInsertRowid);
    db.prepare('INSERT INTO embeddings_vec(rowid, embedding) VALUES (?, ?)').run(
      BigInt(rowid),
      vector,
    );
    return rowid;
  }

  it('runs joined KNN search with k and returns cosine similarity scores', async () => {
    const queryVector = unitVector(0);
    await insertEmbedding('task', 'exact-match', queryVector);
    await insertEmbedding('note', 'orthogonal-match', unitVector(1));
    mocks.embed.mockResolvedValue([queryVector]);

    const { vectorSearch } = await import('./search');
    const limitedHits = await vectorSearch('find the exact match', 1);
    const hits = await vectorSearch('find the exact match', 2);

    expect(limitedHits).toEqual([{ entityType: 'task', entityId: 'exact-match', score: 1 }]);
    expect(mocks.embed).toHaveBeenCalledTimes(2);
    expect(mocks.embed).toHaveBeenLastCalledWith(['find the exact match'], 'query');
    expect(hits).toEqual([
      { entityType: 'task', entityId: 'exact-match', score: 1 },
      { entityType: 'note', entityId: 'orthogonal-match', score: 0 },
    ]);
  });

  it('narrows nearest neighbours to one type and still fills the limit with it', async () => {
    const queryVector = unitVector(0);
    // Two tasks nearer the query than any note, so a mixed top 2 holds no note.
    await insertEmbedding('task', 'near-task', queryVector);
    const close = new Float32Array(4);
    close[0] = 0.9;
    close[1] = 0.1;
    await insertEmbedding('task', 'close-task', close);
    await insertEmbedding('note', 'far-note', unitVector(1));
    await insertEmbedding('stream', 'far-capture', unitVector(2));
    mocks.embed.mockResolvedValue([queryVector]);

    const { vectorSearch } = await import('./search');
    expect((await vectorSearch('plan', 2)).map((hit) => hit.entityId)).toEqual(['near-task', 'close-task']);
    expect(await vectorSearch('plan', 2, { entityType: 'note' })).toEqual([
      { entityType: 'note', entityId: 'far-note', score: 0 },
    ]);
    expect((await vectorSearch('plan', 2, { entityType: 'stream' })).map((hit) => hit.entityId)).toEqual(['far-capture']);
    // Outside clients never reach the stream, even by asking for it.
    expect(await vectorSearch('plan', 2, { entityType: 'stream', includeStream: false })).toEqual([]);
  });

  it('narrows keyword search to one type, and the search operation takes it as type', async () => {
    await openAsServer();
    const q = await import('@/lib/db/queries');
    const task = q.createTask({ title: 'Zebra crossing repaint' });
    const note = q.createNote({ title: 'Zebra field notes', body: 'Stripes' });
    const decision = q.createNote({ title: 'Zebra decision', body: 'Paint it', kind: 'decision' });
    const capture = q.createStream({ rawText: 'saw a zebra today' });

    const { ftsSearch, hybridSearch } = await import('./search');
    const ids = (hits: Array<{ entityId: string }>) => hits.map((hit) => hit.entityId).sort();
    expect(ids(ftsSearch('zebra'))).toEqual([task.id, note.id, decision.id, capture.id].sort());
    expect(ids(ftsSearch('zebra', 20, { entityType: 'task' }))).toEqual([task.id]);
    expect(ids(ftsSearch('zebra', 20, { entityType: 'note' }))).toEqual([note.id, decision.id].sort());
    expect(ids(ftsSearch('zebra', 20, { entityType: 'stream' }))).toEqual([capture.id]);
    expect(ftsSearch('zebra', 20, { entityType: 'stream', includeStream: false })).toEqual([]);
    // A note kind keeps notes of that kind, whatever type is asked for.
    expect(ids(ftsSearch('zebra', 20, { entityType: 'task', noteKind: 'decision' }))).toEqual([decision.id]);
    // No model yet: hybrid answers with keyword hits, narrowed the same way.
    mocks.resolution = { kind: 'local', unavailable: 'The search model is still downloading.' };
    expect(ids(await hybridSearch('zebra', { entityType: 'task' }))).toEqual([task.id]);

    const { GET } = await import('@/lib/server/operations/search');
    const context = { headers: new Headers(), url: 'http://ri.test/api/search', nextUrl: new URL('http://ri.test/api/search'), signal: new AbortController().signal };
    const tasks = await GET({ query: { q: 'zebra', mode: 'keyword', type: 'task' } }, context);
    expect(tasks.ok && tasks.data.map((hit) => [hit.entityType, hit.id])).toEqual([['task', task.id]]);
    const decisions = await GET({ query: { q: 'zebra', mode: 'keyword', kind: 'decision' } }, context);
    expect(decisions.ok && decisions.data.map((hit) => hit.id)).toEqual([decision.id]);
    const wrong = await GET({ query: { q: 'zebra', type: 'area' } }, context);
    expect(wrong).toMatchObject({ ok: false, status: 400 });
  });

  it('searches by meaning only with the model whose vectors are stored', async () => {
    await insertEmbedding('task', 'stored', unitVector(0));
    mocks.embed.mockResolvedValue([unitVector(0)]);
    const { vectorSearch } = await import('./search');
    const { SearchByMeaningUnavailable } = await import('./provider');
    expect(await vectorSearch('anything', 5)).toHaveLength(1);
    // Another model's query vector would compare unlike things: no vector search until the index starts over.
    mocks.resolution = { provider: { kind: 'custom', model: 'custom:https://example.test/v1#other', dimensions: 4, label: 'Other', embed: mocks.embed } };
    await expect(vectorSearch('anything', 5)).rejects.toBeInstanceOf(SearchByMeaningUnavailable);
    mocks.resolution = { kind: 'local', unavailable: 'Search by meaning can’t run on this Mac.' };
    await expect(vectorSearch('anything', 5)).rejects.toThrow('can’t run on this Mac');
  });

  it('merges meaning and keyword hits by rank, a record both find first', async () => {
    await openAsServer();
    const q = await import('@/lib/db/queries');
    const both = q.createTask({ title: 'Book the dentist' });
    const keywordOnly = q.createTask({ title: 'Dentist bill' });
    const meaningOnly = q.createTask({ title: 'Teeth cleaning appointment' });
    await insertEmbedding('task', meaningOnly.id, unitVector(0));
    await insertEmbedding('task', both.id, unitVector(1));
    mocks.embed.mockResolvedValue([unitVector(0)]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { hybridSearch } = await import('./search');
    const hits = await hybridSearch('dentist', { limit: 3 });
    expect(hits[0].entityId).toBe(both.id);
    expect(hits.map((hit) => hit.entityId).sort()).toEqual([both.id, keywordOnly.id, meaningOnly.id].sort());
    expect(hits.every((hit, index) => index === 0 || hit.score <= hits[index - 1].score)).toBe(true);
    expect(hits[0].score).toBeLessThanOrEqual(1);
    // Keywords alone when the model is unavailable, first hit scoring 1, and nothing logged.
    mocks.resolution = { kind: 'local', unavailable: 'The search model is still downloading.' };
    const keywords = await hybridSearch('dentist', { limit: 3 });
    expect(keywords.map((hit) => hit.entityId).sort()).toEqual([both.id, keywordOnly.id].sort());
    expect(keywords[0].score).toBeCloseTo(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a real model failure and still answers with keywords', async () => {
    await openAsServer();
    const q = await import('@/lib/db/queries');
    const task = q.createTask({ title: 'Quarterly invoices' });
    await insertEmbedding('task', task.id, unitVector(0));
    mocks.embed.mockRejectedValue(new Error('The search model stopped.'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { hybridSearch } = await import('./search');
    expect((await hybridSearch('invoices')).map((hit) => hit.entityId)).toEqual([task.id]);
    expect(warn).toHaveBeenCalledWith('[search] vector search failed, using keywords:', 'The search model stopped.');
  });
});
