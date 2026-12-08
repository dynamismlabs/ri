import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawDb } from '@/lib/db';
import * as q from '@/lib/db/queries';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import { embedWithEndpoint, normalizeBaseUrl } from './custom';
import { stopSearchIndex } from './indexer';
import { customModelId, customProvider, resolveProvider } from './provider';
import { searchIndexRouter } from './router';
import { customProviderKey, readSearchSettings, saveCustomProvider, useLocalProvider } from './settings';
import { readSpace } from './space';

let home: TestHome;
beforeEach(async () => {
  vi.stubEnv('RI_MIRROR_DISABLED', '1');
  vi.stubEnv('RI_SEARCH_MODEL_DOWNLOAD', 'off');
  home = await createTestHome({ prefix: 'ri-search-provider-' });
});
afterEach(async () => {
  stopSearchIndex();
  vi.unstubAllGlobals();
  await home.cleanup();
  vi.unstubAllEnvs();
});

/** An OpenAI-compatible embeddings endpoint answering vectors of `dimensions` numbers. */
function endpoint(dimensions = 3, status = 200) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (status !== 200) return new Response('{"error":{"message":"nope"}}', { status });
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    // Answered out of order, as some servers do: Ri orders them by index.
    const data = input.map((text, index) => ({ index, embedding: Array.from({ length: dimensions }, (_, at) => text.length + at) })).reverse();
    return Response.json({ data });
  });
}

function caller() {
  return searchIndexRouter.createCaller({
    request: new Request('http://localhost/api/trpc/searchIndex'),
    key: { apiKeyId: 'fixture-viewer', scope: 'viewer', location: 'home', workerDeviceId: null, sessionChatId: null },
  } as never);
}

describe('another provider', () => {
  it('stores its address cleanly and refuses addresses that would leak or misroute', () => {
    expect(normalizeBaseUrl(' https://api.openai.com/v1/ ')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('http://localhost:11434/v1/embeddings')).toBe('http://localhost:11434/v1');
    expect(() => normalizeBaseUrl('api.openai.com')).toThrow('like https://api.openai.com/v1');
    expect(() => normalizeBaseUrl('https://user:key@example.com/v1')).toThrow('API key field');
    expect(() => normalizeBaseUrl('ftp://example.com')).toThrow('https://');
    expect(() => normalizeBaseUrl('https://example.com/v1?key=1')).toThrow('query');
  });

  it('asks the OpenAI embeddings API, in order, with the key only when there is one', async () => {
    const fetch = endpoint();
    const vectors = await embedWithEndpoint({ baseUrl: 'https://api.example.test/v1', model: 'text-embedding-3-small', apiKey: 'sk-test', fetcher: fetch as never }, ['a', 'bbb']);
    expect(vectors.map((vector) => Array.from(vector))).toEqual([[1, 2, 3], [3, 4, 5]]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/v1/embeddings');
    expect(init?.headers).toMatchObject({ authorization: 'Bearer sk-test' });
    expect(JSON.parse(String(init?.body))).toEqual({ model: 'text-embedding-3-small', input: ['a', 'bbb'], encoding_format: 'float' });
    await embedWithEndpoint({ baseUrl: 'http://localhost:11434/v1', model: 'nomic-embed-text', apiKey: null, fetcher: fetch as never }, ['x']);
    expect(fetch.mock.calls[1][1]?.headers).not.toHaveProperty('authorization');
  });

  it('explains a refused key, a wrong address and an unreachable server', async () => {
    const options = { baseUrl: 'https://api.example.test/v1', model: 'm', apiKey: 'bad' };
    await expect(embedWithEndpoint({ ...options, fetcher: endpoint(3, 401) as never }, ['a'])).rejects.toThrow('didn’t accept the API key');
    await expect(embedWithEndpoint({ ...options, fetcher: endpoint(3, 404) as never }, ['a'])).rejects.toThrow('no model named m');
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(embedWithEndpoint({ ...options, fetcher: down as never }, ['a'])).rejects.toThrow('couldn’t be reached');
    const wrongShape = vi.fn(async () => Response.json({ data: [{ embedding: 'nope' }] }));
    await expect(embedWithEndpoint({ ...options, fetcher: wrongShape as never }, ['a'])).rejects.toThrow('wasn’t a list of embeddings');
  });

  it('seals the key, keeps it for the same address, and never sends it to a new one', async () => {
    await saveCustomProvider({ baseUrl: 'https://api.example.test/v1', model: 'm', dimensions: 3 }, 'sk-secret-value');
    const file = fs.readFileSync(path.join(home.configDir, 'search.json'), 'utf8');
    expect(file).not.toContain('sk-secret-value');
    expect(fs.statSync(path.join(home.configDir, 'search.json')).mode & 0o777).toBe(0o600);
    expect(await customProviderKey()).toBe('sk-secret-value');
    expect(readSearchSettings()).toEqual({ provider: 'custom', custom: { baseUrl: 'https://api.example.test/v1', model: 'm', dimensions: 3, hasKey: true } });
    await saveCustomProvider({ baseUrl: 'https://api.example.test/v1', model: 'm2', dimensions: 3 }, undefined);
    expect(await customProviderKey()).toBe('sk-secret-value');
    await saveCustomProvider({ baseUrl: 'https://elsewhere.test/v1', model: 'm2', dimensions: 3 }, undefined);
    expect(await customProviderKey()).toBeNull();
    // Back to local keeps the other provider's details for switching back.
    useLocalProvider();
    expect(readSearchSettings()).toMatchObject({ provider: 'local', custom: { baseUrl: 'https://elsewhere.test/v1' } });
  });

  it('is its own vector space, and refuses vectors that changed size', async () => {
    const custom = { baseUrl: 'https://api.example.test/v1', model: 'm', dimensions: 3 };
    expect(customModelId(custom)).toBe('custom:https://api.example.test/v1#m');
    await saveCustomProvider(custom, null);
    expect(resolveProvider()).toMatchObject({ provider: { kind: 'custom', model: customModelId(custom), dimensions: 3, label: 'm' } });
    await expect(customProvider(custom, endpoint(5) as never).embed(['a'], 'document')).rejects.toThrow('changed size');
  });

  it('is checked before it’s saved, then indexes every record with it', async () => {
    const task = q.createTask({ title: 'Renew the lease', rawInput: 'Renew the lease' });
    vi.stubGlobal('fetch', endpoint(5));
    const status = await caller().useCustom({ baseUrl: 'https://api.example.test/v1/', model: 'text-embedding-3-small', apiKey: 'sk-new' });
    expect(status).toMatchObject({ provider: 'custom', custom: { baseUrl: 'https://api.example.test/v1', model: 'text-embedding-3-small', dimensions: 5, hasKey: true } });
    await vi.waitFor(() => expect(readSpace(getRawDb())).toEqual({ model: 'custom:https://api.example.test/v1#text-embedding-3-small', dimensions: 5 }));
    await vi.waitFor(() => expect(getRawDb().prepare('SELECT entity_id FROM embeddings').pluck().all()).toEqual([task.id]));
    const after = await caller().status();
    expect(after).toMatchObject({ mode: 'meaning', provider: 'custom', indexed: 1 });
  });

  it('isn’t saved when it doesn’t answer, and the Home keeps its model', async () => {
    vi.stubGlobal('fetch', endpoint(5, 401));
    await expect(caller().useCustom({ baseUrl: 'https://api.example.test/v1', model: 'm', apiKey: 'sk-wrong' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('API key') });
    expect(readSearchSettings()).toEqual({ provider: 'local' });
    await expect(caller().useCustom({ baseUrl: 'not a url', model: 'm' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('switches back to the model on this computer', async () => {
    await saveCustomProvider({ baseUrl: 'https://api.example.test/v1', model: 'm', dimensions: 3 }, null);
    const status = await caller().useLocal();
    expect(status).toMatchObject({ provider: 'local', mode: 'keywords' });
    expect(readSearchSettings().provider).toBe('local');
  });
});
