import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawDb } from '@/lib/db';
import * as q from '@/lib/db/queries';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import { embedWithEndpoint, normalizeBaseUrl } from './custom';
import { stopSearchIndex } from './indexer';
import { LOCAL_MODELS, localModelFolder } from './local/model';
import { customModelId, customProvider, resolveProvider, SearchProviderChanged, serviceProvider } from './provider';
import { runSearchIndex } from './indexer';
import { searchIndexRouter } from './router';
import { SERVICES } from './services';
import { readSearchSettings, saveSearchChoice, searchKey } from './settings';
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

/** An OpenAI-shaped embeddings endpoint answering vectors of `dimensions` numbers. */
function endpoint(dimensions = 3, status = 200) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (status !== 200) return new Response('{"error":{"message":"nope"}}', { status });
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    // Answered out of order, as some servers do: Ri orders them by index.
    const data = input.map((text, index) => ({ index, embedding: Array.from({ length: dimensions }, (_, at) => text.length + at) })).reverse();
    return Response.json({ data });
  });
}
const bodies = (fetch: ReturnType<typeof endpoint>) => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

function caller() {
  return searchIndexRouter.createCaller({
    request: new Request('http://localhost/api/trpc/searchIndex'),
    key: { apiKeyId: 'fixture-viewer', scope: 'viewer', location: 'home', workerDeviceId: null, sessionChatId: null },
  } as never);
}

describe('the embeddings API', () => {
  it('stores an address cleanly and refuses addresses that would leak or misroute', () => {
    expect(normalizeBaseUrl(' https://api.openai.com/v1/ ')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('http://localhost:11434/v1/embeddings')).toBe('http://localhost:11434/v1');
    expect(() => normalizeBaseUrl('api.openai.com')).toThrow('like https://api.openai.com/v1');
    expect(() => normalizeBaseUrl('https://user:key@example.com/v1')).toThrow('API key field');
    expect(() => normalizeBaseUrl('ftp://example.com')).toThrow('https://');
    expect(() => normalizeBaseUrl('https://example.com/v1?key=1')).toThrow('query');
  });

  it('asks in order, with the key only when there is one, and never names a format', async () => {
    const fetch = endpoint();
    const vectors = await embedWithEndpoint({ baseUrl: 'https://api.example.test/v1', model: 'm', apiKey: 'sk-test', fetcher: fetch as never }, ['a', 'bbb']);
    expect(vectors.map((vector) => Array.from(vector))).toEqual([[1, 2, 3], [3, 4, 5]]);
    expect(fetch.mock.calls[0][0]).toBe('https://api.example.test/v1/embeddings');
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ authorization: 'Bearer sk-test' });
    // Voyage rejects encoding_format "float", and floats are everyone's default.
    expect(bodies(fetch)[0]).toEqual({ model: 'm', input: ['a', 'bbb'] });
    await embedWithEndpoint({ baseUrl: 'http://localhost:11434/v1', model: 'nomic-embed-text', apiKey: null, fetcher: fetch as never }, ['x']);
    expect(fetch.mock.calls[1][1]?.headers).not.toHaveProperty('authorization');
  });

  it('explains a refused key, a wrong address and an unreachable server', async () => {
    const options = { baseUrl: 'https://api.example.test/v1', model: 'm', apiKey: 'bad' };
    await expect(embedWithEndpoint({ ...options, fetcher: endpoint(3, 401) as never }, ['a'])).rejects.toThrow('didn’t accept the API key');
    await expect(embedWithEndpoint({ ...options, fetcher: endpoint(3, 404) as never }, ['a'])).rejects.toThrow('no model named m');
    const gemini = vi.fn(async () => Response.json({ error: { code: 400, message: 'Please pass a valid API key' } }, { status: 400 }));
    await expect(embedWithEndpoint({ ...options, fetcher: gemini as never }, ['a'])).rejects.toThrow('didn’t accept the API key');
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(embedWithEndpoint({ ...options, fetcher: down as never }, ['a'])).rejects.toThrow('couldn’t be reached');
    const wrongShape = vi.fn(async () => Response.json({ data: [{ embedding: 'nope' }] }));
    await expect(embedWithEndpoint({ ...options, fetcher: wrongShape as never }, ['a'])).rejects.toThrow('wasn’t a list of embeddings');
  });
});

describe('services', () => {
  const run = async (id: keyof typeof SERVICES, texts: string[], kind: 'query' | 'document') => {
    const fetch = endpoint();
    await serviceProvider(SERVICES[id], { model: SERVICES[id].models[0].id, dimensions: 3 }, { apiKey: 'k', fetcher: fetch as never }).embed(texts, kind);
    return { fetch, bodies: bodies(fetch) };
  };

  it('sends each service only the fields it takes', async () => {
    expect((await run('openai', ['a'], 'query')).bodies).toEqual([{ model: 'text-embedding-3-small', input: ['a'] }]);
    expect((await run('voyage', ['a'], 'query')).bodies).toEqual([{ model: 'voyage-4', input: ['a'], input_type: 'query' }]);
    expect((await run('voyage', ['a'], 'document')).bodies[0].input_type).toBe('document');
    expect((await run('jina', ['a'], 'query')).bodies[0].task).toBe('retrieval.query');
    expect((await run('jina', ['a'], 'document')).bodies[0].task).toBe('retrieval.passage');
    expect((await run('mistral', ['a'], 'document')).bodies).toEqual([{ model: 'mistral-embed', input: ['a'] }]);
    // Gemini takes no task field: the model's own prompts go in the text.
    const gemini = await run('gemini', ['a'], 'query');
    expect(gemini.bodies).toEqual([{ model: 'gemini-embedding-2', input: ['task: search result | query: a'] }]);
    expect((await run('gemini', ['a'], 'document')).bodies[0].input).toEqual(['title: none | text: a']);
    expect(gemini.fetch.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/openai/embeddings');
  });

  it('keeps each request inside the service’s limits', async () => {
    const texts = Array.from({ length: 10 }, (_, index) => `${index}`.padEnd(20_000, 'x'));
    const mistral = await run('mistral', texts, 'document');
    expect(mistral.bodies.map((body) => (body.input as string[]).length)).toEqual([4, 4, 2]);
    expect((mistral.bodies[0].input as string[])[0]).toHaveLength(12_000);
    expect((await run('openai', texts, 'document')).bodies.map((body) => (body.input as string[]).length)).toEqual([10]);
  });

  it('are their own vector spaces, by service and model, and refuse vectors that changed size', async () => {
    const openai = serviceProvider(SERVICES.openai, { model: 'text-embedding-3-large', dimensions: 3072 });
    expect(openai).toMatchObject({ kind: 'service', model: 'service:openai#text-embedding-3-large', label: 'OpenAI text-embedding-3-large' });
    await expect(serviceProvider(SERVICES.openai, { model: 'text-embedding-3-small', dimensions: 4 }, { apiKey: 'k', fetcher: endpoint(5) as never }).embed(['a'], 'query')).rejects.toThrow('changed size');
    expect(customModelId({ baseUrl: 'http://localhost:11434/v1', model: 'nomic-embed-text' })).toBe('custom:http://localhost:11434/v1#nomic-embed-text');
    await expect(customProvider({ baseUrl: 'http://x.test/v1', model: 'm', dimensions: 3 }, { apiKey: null, fetcher: endpoint(5) as never }).embed(['a'], 'document')).rejects.toThrow('changed size');
  });
});

describe('search settings', () => {
  it('start with EmbeddingGemma on this computer', () => {
    expect(readSearchSettings()).toEqual({ choice: { kind: 'local', model: 'embeddinggemma' }, keys: { services: [], custom: false } });
    // Turned off for tests, or, on an Intel Mac, no engine at all.
    expect(resolveProvider()).toMatchObject({ kind: 'local', unavailable: expect.stringMatching(/turned off here|Intel Macs/) });
  });

  it('seal a key per service, keep it when switching away and back, and never send another provider’s key to a new address', async () => {
    await saveSearchChoice({ kind: 'service', service: 'openai', model: 'text-embedding-3-small', dimensions: 1536 }, 'sk-openai-secret');
    const file = path.join(home.configDir, 'search.json');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-openai-secret');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(await searchKey('openai')).toBe('sk-openai-secret');
    await saveSearchChoice({ kind: 'service', service: 'voyage', model: 'voyage-4', dimensions: 1024 }, 'pa-voyage');
    await saveSearchChoice({ kind: 'local', model: 'bge-small' });
    expect(readSearchSettings().keys).toEqual({ services: ['openai', 'voyage'], custom: false });
    expect(await searchKey('openai')).toBe('sk-openai-secret');
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://one.test/v1', model: 'm', dimensions: 3 }, 'custom-key');
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://one.test/v1', model: 'm2', dimensions: 3 });
    expect(await searchKey('custom')).toBe('custom-key');
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://two.test/v1', model: 'm2', dimensions: 3 });
    expect(await searchKey('custom')).toBeNull();
    await saveSearchChoice({ kind: 'service', service: 'openai', model: 'text-embedding-3-small', dimensions: 1536 }, null);
    expect(await searchKey('openai')).toBeNull();
  });

  it('fall back to the default model when the file names one this Ri doesn’t offer', () => {
    fs.mkdirSync(home.configDir, { recursive: true });
    fs.writeFileSync(path.join(home.configDir, 'search.json'), JSON.stringify({ version: 1, choice: { kind: 'service', service: 'retired', model: 'x', dimensions: 3 }, keys: {} }));
    expect(readSearchSettings().choice).toEqual({ kind: 'local', model: 'embeddinggemma' });
  });
});

describe('Settings, Search', () => {
  it('checks a service with its key before using it, then indexes every record with it and removes local models', async () => {
    const task = q.createTask({ title: 'Renew the lease', rawInput: 'Renew the lease' });
    const leftover = path.join(home.workDir, 'search-model', localModelFolder(LOCAL_MODELS.embeddinggemma));
    fs.mkdirSync(leftover, { recursive: true });
    const fetch = endpoint(5);
    vi.stubGlobal('fetch', fetch);
    const status = await caller().useService({ service: 'voyage', model: 'voyage-4-lite', apiKey: 'pa-new' });
    expect(fetch.mock.calls[0][0]).toBe('https://api.voyageai.com/v1/embeddings');
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ authorization: 'Bearer pa-new' });
    expect(status).toMatchObject({ choice: { kind: 'service', service: 'voyage', model: 'voyage-4-lite', dimensions: 5 }, keys: { services: ['voyage'] } });
    expect(fs.existsSync(leftover)).toBe(false);
    await vi.waitFor(() => expect(readSpace(getRawDb())).toEqual({ model: 'service:voyage#voyage-4-lite', dimensions: 5 }));
    await vi.waitFor(() => expect(getRawDb().prepare('SELECT entity_id FROM embeddings').pluck().all()).toEqual([task.id]));
    expect(await caller().status()).toMatchObject({ mode: 'meaning', label: 'Voyage AI voyage-4-lite', indexed: 1 });
    // Later: another model of the same service, with the saved key.
    await caller().useService({ service: 'voyage', model: 'voyage-4' });
    expect(fetch.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ authorization: 'Bearer pa-new' });
  });

  it('asks for a key, refuses models a service doesn’t offer, and keeps the current choice when a check fails', async () => {
    await expect(caller().useService({ service: 'openai' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Enter your OpenAI API key.' });
    await expect(caller().useService({ service: 'openai', model: 'gpt-5', apiKey: 'sk' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    vi.stubGlobal('fetch', endpoint(5, 401));
    await expect(caller().useService({ service: 'openai', apiKey: 'sk-wrong' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('API key') });
    expect(readSearchSettings().choice).toEqual({ kind: 'local', model: 'embeddinggemma' });
    expect(readSearchSettings().keys.services).toEqual([]);
  });

  it('uses another provider at any OpenAI-compatible address', async () => {
    vi.stubGlobal('fetch', endpoint(4));
    const status = await caller().useCustom({ baseUrl: 'http://localhost:11434/v1/', model: 'nomic-embed-text' });
    expect(status).toMatchObject({ choice: { kind: 'custom', baseUrl: 'http://localhost:11434/v1', model: 'nomic-embed-text', dimensions: 4 }, keys: { custom: false } });
    await expect(caller().useCustom({ baseUrl: 'not a url', model: 'm' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('switches to another model on this computer, which downloads by itself', async () => {
    await saveSearchChoice({ kind: 'service', service: 'openai', model: 'text-embedding-3-small', dimensions: 3 }, 'sk');
    const status = await caller().useLocal({ model: 'nomic-embed' });
    expect(status).toMatchObject({ choice: { kind: 'local', model: 'nomic-embed' }, mode: 'keywords', label: 'Nomic Embed Text v1.5' });
    expect(readSearchSettings().keys.services).toEqual(['openai']);
  });

  it('never sends a new address’s key to the address a running index started with', async () => {
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://old.example.test/v1', model: 'm', dimensions: 3 }, 'old-key');
    const old = customProvider({ baseUrl: 'https://old.example.test/v1', model: 'm', dimensions: 3 }, { fetcher: endpoint(3) as never });
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://new.example.test/v1', model: 'm', dimensions: 3 }, 'new-key');
    await expect(old.embed(['a'], 'document')).rejects.toBeInstanceOf(SearchProviderChanged);
  });

  it('stops a running index when the person switches provider, and sends it nothing more', async () => {
    for (let index = 0; index < 20; index++) q.createTask({ title: `Task ${index}`, rawInput: `Task ${index}` });
    await saveSearchChoice({ kind: 'custom', baseUrl: 'https://old.example.test/v1', model: 'm', dimensions: 3 }, 'old-key');
    const answer = endpoint(3);
    const calls: Array<{ url: string; key: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), key: (init?.headers as Record<string, string> | undefined)?.authorization });
      // The person switches while the first batch of 16 is being indexed.
      if (calls.length === 1) await saveSearchChoice({ kind: 'custom', baseUrl: 'https://new.example.test/v1', model: 'm', dimensions: 3 }, 'new-key');
      return answer(url, init);
    }));
    await runSearchIndex();
    expect(calls).toEqual([{ url: 'https://old.example.test/v1/embeddings', key: 'Bearer old-key' }]);
  });
});
