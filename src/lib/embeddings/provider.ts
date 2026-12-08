/**
 * The model that turns text into vectors for this Home, as one interface for
 * the index (records) and for search (queries). Either the model Ri runs on
 * the computer or the provider chosen in Settings, Search (docs/search.md).
 */
import { processState } from '@/lib/process-state';
import { embedWithEndpoint } from './custom';
import { LocalEmbeddingEngine } from './local/engine';
import { LocalModelInstaller, localModelDownloadAllowed, localModelPaths } from './local/install';
import { LOCAL_DOCUMENT_PREFIX, LOCAL_MODEL_DIMENSIONS, LOCAL_MODEL_ID, LOCAL_MODEL_LABEL, LOCAL_QUERY_PREFIX } from './local/model';
import { customProviderKey, readSearchSettings, type CustomProviderSettings } from './settings';
import type { EmbeddingSpace } from './space';

export type EmbeddingKind = 'query' | 'document';

export interface EmbeddingProvider {
  kind: 'local' | 'custom';
  /** Stored with the vectors (`embeddings_space.model`): a different id starts a new index. */
  model: string;
  dimensions: number;
  /** For people: the model's name. */
  label: string;
  embed(texts: string[], kind: EmbeddingKind): Promise<Float32Array[]>;
}

export type ProviderResolution =
  | { provider: EmbeddingProvider }
  | { kind: 'local' | 'custom'; unavailable: string };

/** Search can't compare by meaning right now. Expected, so it isn't logged as a failure. */
export class SearchByMeaningUnavailable extends Error {}

/** Characters of a record the local model is given. It reads 2,048 tokens of them. */
const LOCAL_MAX_CHARS = 28_000;

export function spaceOf(provider: Pick<EmbeddingProvider, 'model' | 'dimensions'>): EmbeddingSpace {
  return { model: provider.model, dimensions: provider.dimensions };
}

/** One installer per process: the download it runs is shared by every bundle. */
export function localInstaller(): LocalModelInstaller {
  return processState('search.local-installer', () => new LocalModelInstaller());
}

/** One engine per model folder per process, so every bundle shares the loaded model. */
export function localEngine(): LocalEmbeddingEngine {
  const engines = processState('search.local-engines', () => new Map<string, LocalEmbeddingEngine>());
  const dir = localModelPaths().model;
  let engine = engines.get(dir);
  if (!engine) { engine = new LocalEmbeddingEngine(dir); engines.set(dir, engine); }
  return engine;
}

export function localProvider(engine: Pick<LocalEmbeddingEngine, 'embed'> = localEngine()): EmbeddingProvider {
  return {
    kind: 'local',
    model: LOCAL_MODEL_ID,
    dimensions: LOCAL_MODEL_DIMENSIONS,
    label: LOCAL_MODEL_LABEL,
    embed: (texts, kind) => engine.embed(
      texts.map((text) => (kind === 'query' ? LOCAL_QUERY_PREFIX : LOCAL_DOCUMENT_PREFIX) + text.slice(0, LOCAL_MAX_CHARS)),
      kind,
    ),
  };
}

/** A custom provider's vectors are its own space: the address, model and size together. */
export function customModelId(custom: CustomProviderSettings): string {
  return `custom:${custom.baseUrl}#${custom.model}`;
}

export function customProvider(custom: CustomProviderSettings, fetcher?: typeof fetch): EmbeddingProvider {
  return {
    kind: 'custom',
    model: customModelId(custom),
    dimensions: custom.dimensions,
    label: custom.model,
    embed: async (texts) => {
      const vectors = await embedWithEndpoint({ baseUrl: custom.baseUrl, model: custom.model, apiKey: await customProviderKey(), fetcher }, texts);
      if (vectors.some((vector) => vector.length !== custom.dimensions)) {
        throw new Error(`The provider’s vectors changed size (expected ${custom.dimensions}). Save it again in Settings, Search.`);
      }
      return vectors;
    },
  };
}

/** What indexes and searches this Home now, or why nothing can. */
export function resolveProvider(): ProviderResolution {
  const settings = readSearchSettings();
  if (settings.provider === 'custom' && settings.custom) return { provider: customProvider(settings.custom) };
  const status = localInstaller().status();
  if (status.phase === 'installed') return { provider: localProvider() };
  if (status.phase === 'unsupported') return { kind: 'local', unavailable: status.unavailable ?? 'Search by meaning can’t run on this computer.' };
  if (status.phase === 'error') return { kind: 'local', unavailable: `The search model couldn’t download: ${status.error}` };
  if (!localModelDownloadAllowed()) return { kind: 'local', unavailable: 'Downloading the search model is turned off here.' };
  return { kind: 'local', unavailable: 'The search model is still downloading.' };
}
