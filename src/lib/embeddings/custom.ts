/**
 * Another provider's embeddings, over the OpenAI embeddings API that OpenAI,
 * Ollama, LM Studio, Gemini and many others answer: POST `<base>/embeddings`
 * with a model and a list of inputs. Only used when the person chose it in
 * Settings, Search, and then each record's text goes to that provider.
 */

/** Characters of one record sent. About 7,000 tokens, under common models' limits. */
const MAX_CHARS = 28_000;
const BATCH = 32;
const TIMEOUT_MS = 60_000;

export interface EndpointOptions {
  baseUrl: string;
  model: string;
  apiKey: string | null;
  fetcher?: typeof fetch;
}

/** The base URL as Ri stores it: http(s), no credentials or query, no trailing slash. */
export function normalizeBaseUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error('Enter the provider’s address, like https://api.openai.com/v1.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The address starts with https:// or http://.');
  if (url.username || url.password) throw new Error('Put the key in the API key field, not in the address.');
  if (url.search || url.hash) throw new Error('The address can’t have a query or a # part.');
  const text = url.href.replace(/\/+$/, '');
  return text.endsWith('/embeddings') ? text.slice(0, -'/embeddings'.length) : text;
}

export async function embedWithEndpoint(options: EndpointOptions, texts: string[]): Promise<Float32Array[]> {
  const vectors: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += BATCH) {
    vectors.push(...await embedBatch(options, texts.slice(start, start + BATCH)));
  }
  return vectors;
}

async function embedBatch(options: EndpointOptions, texts: string[]): Promise<Float32Array[]> {
  const response = await (options.fetcher ?? fetch)(`${options.baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
    },
    body: JSON.stringify({ model: options.model, input: texts.map((text) => text.slice(0, MAX_CHARS)), encoding_format: 'float' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((error: unknown) => {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'didn’t answer within a minute' : 'couldn’t be reached';
    throw new Error(`The provider ${reason}.`);
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (response.status === 401 || response.status === 403) throw new Error('The provider didn’t accept the API key.');
    if (response.status === 404) throw new Error(`The provider has no embeddings at that address, or no model named ${options.model}.`);
    throw new Error(`The provider answered ${response.status}${detail ? `: ${detail}` : ''}.`);
  }
  const body = await response.json().catch(() => null) as { data?: Array<{ embedding?: unknown; index?: number }> } | null;
  const data = body?.data;
  if (!Array.isArray(data) || data.length !== texts.length) throw new Error('The provider’s answer wasn’t a list of embeddings.');
  const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return ordered.map((item) => {
    if (!Array.isArray(item.embedding) || item.embedding.length === 0 || !item.embedding.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('The provider’s answer wasn’t a list of embeddings.');
    }
    return Float32Array.from(item.embedding as number[]);
  });
}
