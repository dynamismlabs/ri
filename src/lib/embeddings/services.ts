/**
 * Embedding services a person can use by adding an API key (docs/search.md).
 *
 * Each answers the OpenAI embeddings shape at `<baseUrl>/embeddings`, but they
 * differ in what else a request may carry, and several reject a field they
 * don't know (Gemini, Voyage, Mistral). So each lists exactly the fields it
 * takes. Checked against their docs, and Gemini's and Voyage's request
 * validation live without a key, on 2026-12-08. Nothing here sends
 * `encoding_format`: Voyage rejects `"float"`, and floats are everyone's default.
 *
 * Anything else that speaks the same API (Ollama, LM Studio, OpenRouter,
 * Cohere's compatibility API) is "Another provider".
 */
import type { EmbeddingKind } from './provider';

export type ServiceId = 'openai' | 'gemini' | 'voyage' | 'jina' | 'mistral';

export interface EmbeddingService {
  id: ServiceId;
  label: string;
  baseUrl: string;
  /** The first is the default. */
  models: { id: string; label: string }[];
  /** For people: price and anything to know first, in one sentence. */
  summary: string;
  /** Where a person gets a key. */
  keyUrl: string;
  /** Records per request, and characters of each, within the service's limits. */
  batch: number;
  maxChars: number;
  /** Fields the service takes that tell queries from records. */
  fields?: (kind: EmbeddingKind) => Record<string, unknown>;
  /** Or the same as words at the start of the text. */
  prefix?: Record<EmbeddingKind, string>;
}

export const SERVICES: Record<ServiceId, EmbeddingService> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'text-embedding-3-small', label: 'text-embedding-3-small' },
      { id: 'text-embedding-3-large', label: 'text-embedding-3-large (better, costs more)' },
    ],
    summary: 'About 2 cents per million tokens with the small model.',
    keyUrl: 'https://platform.openai.com/api-keys',
    batch: 32,
    maxChars: 28_000,
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: [{ id: 'gemini-embedding-2', label: 'gemini-embedding-2' }],
    summary: 'Has a free tier. On it, Google may use what you send to improve its products.',
    keyUrl: 'https://aistudio.google.com/apikey',
    batch: 32,
    maxChars: 28_000,
    // gemini-embedding-2 takes no task field. These prompts are how it tells a query from a record.
    prefix: { query: 'task: search result | query: ', document: 'title: none | text: ' },
  },
  voyage: {
    id: 'voyage',
    label: 'Voyage AI',
    baseUrl: 'https://api.voyageai.com/v1',
    models: [
      { id: 'voyage-4', label: 'voyage-4' },
      { id: 'voyage-4-large', label: 'voyage-4-large (best, costs more)' },
      { id: 'voyage-4-lite', label: 'voyage-4-lite (cheapest)' },
    ],
    summary: 'Specialists in search. The first 200 million tokens are free.',
    keyUrl: 'https://dashboard.voyageai.com/organization/api-keys',
    batch: 32,
    maxChars: 28_000,
    fields: (kind) => ({ input_type: kind }),
  },
  jina: {
    id: 'jina',
    label: 'Jina AI',
    baseUrl: 'https://api.jina.ai/v1',
    models: [
      { id: 'jina-embeddings-v5-text-small', label: 'jina-embeddings-v5-text-small' },
      { id: 'jina-embeddings-v5-text-nano', label: 'jina-embeddings-v5-text-nano (cheaper)' },
    ],
    summary: 'About 5 cents per million tokens with the small model.',
    keyUrl: 'https://jina.ai/api-dashboard/key-manager',
    batch: 32,
    maxChars: 28_000,
    fields: (kind) => ({ task: kind === 'query' ? 'retrieval.query' : 'retrieval.passage' }),
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    models: [{ id: 'mistral-embed', label: 'mistral-embed' }],
    summary: 'Needs a paid plan or prepaid credits. Free keys can’t use the API.',
    keyUrl: 'https://console.mistral.ai/api-keys',
    // About 16,000 tokens per request: four records of up to about 3,000 each.
    batch: 4,
    maxChars: 12_000,
  },
};

export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];

export function isServiceId(value: unknown): value is ServiceId {
  return typeof value === 'string' && value in SERVICES;
}
