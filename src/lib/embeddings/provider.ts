/**
 * The model that turns text into vectors for this Home, as one interface for
 * the index (records) and for search (queries): a model on the computer, a
 * service with an API key, or another provider, as chosen in Settings, Search
 * (docs/search.md).
 */
import { processState } from '@/lib/process-state';
import { embedWithEndpoint } from './custom';
import { LocalEmbeddingEngine } from './local/engine';
import { LocalModelInstaller, localModelDownloadAllowed, localModelPaths } from './local/install';
import { LOCAL_MODELS, type LocalModel } from './local/model';
import { SERVICES, type EmbeddingService } from './services';
import { readSearchSettings, searchKey, type CustomProvider, type RemoteModel, type SearchChoice } from './settings';
import type { EmbeddingSpace } from './space';

export type EmbeddingKind = 'query' | 'document';

export interface EmbeddingProvider {
  kind: SearchChoice['kind'];
  /** Stored with the vectors (`embeddings_space.model`): a different id starts a new index. */
  model: string;
  dimensions: number;
  /** For people: the model's name, and whose it is. */
  label: string;
  embed(texts: string[], kind: EmbeddingKind): Promise<Float32Array[]>;
}

export type ProviderResolution =
  | { provider: EmbeddingProvider }
  | { kind: SearchChoice['kind']; unavailable: string };

/** Search can't compare by meaning right now. Expected, so it isn't logged as a failure. */
export class SearchByMeaningUnavailable extends Error {}

/** Characters of a record a local model is given. They read 512 to 2,048 tokens of it. */
const LOCAL_MAX_CHARS = 28_000;

export function spaceOf(provider: Pick<EmbeddingProvider, 'model' | 'dimensions'>): EmbeddingSpace {
  return { model: provider.model, dimensions: provider.dimensions };
}

/** One installer per model per process: the download it runs is shared by every bundle. */
export function localInstaller(model: LocalModel): LocalModelInstaller {
  const installers = processState('search.local-installers', () => new Map<string, LocalModelInstaller>());
  let installer = installers.get(model.id);
  if (!installer) { installer = new LocalModelInstaller(model); installers.set(model.id, installer); }
  return installer;
}

/** One engine per model folder per process, so every bundle shares the loaded model. */
export function localEngine(model: LocalModel): LocalEmbeddingEngine {
  const engines = processState('search.local-engines', () => new Map<string, LocalEmbeddingEngine>());
  const dir = localModelPaths(model).model;
  let engine = engines.get(dir);
  if (!engine) { engine = new LocalEmbeddingEngine(model, dir); engines.set(dir, engine); }
  return engine;
}

/** Stop every loaded local model in this process (another one, or a service, was chosen). */
export function stopLocalEngines(): void {
  for (const engine of processState('search.local-engines', () => new Map<string, LocalEmbeddingEngine>()).values()) engine.stop();
}

export function localProvider(model: LocalModel, engine: Pick<LocalEmbeddingEngine, 'embed'> = localEngine(model)): EmbeddingProvider {
  return {
    kind: 'local',
    model: model.space,
    dimensions: model.dimensions,
    label: model.label,
    embed: (texts, kind) => engine.embed(
      texts.map((text) => (kind === 'query' ? model.queryPrefix : model.documentPrefix) + text.slice(0, LOCAL_MAX_CHARS)),
      kind,
    ),
  };
}

export function serviceModelId(service: EmbeddingService, model: string): string {
  return `service:${service.id}#${model}`;
}

/** A custom provider's vectors are its own space: the address and model together. */
export function customModelId(custom: Pick<CustomProvider, 'baseUrl' | 'model'>): string {
  return `custom:${custom.baseUrl}#${custom.model}`;
}

/**
 * Vectors that changed size mean the provider changed its model under the
 * same name. A size of 0 is unknown yet: the check before a provider is saved.
 */
function checkSize(vectors: Float32Array[], dimensions: number): Float32Array[] {
  if (dimensions > 0 && vectors.some((vector) => vector.length !== dimensions)) {
    throw new Error(`The provider’s vectors changed size (expected ${dimensions}). Choose it again in Settings, Search.`);
  }
  return vectors;
}

export function serviceProvider(service: EmbeddingService, choice: RemoteModel, options: { apiKey?: string | null; fetcher?: typeof fetch } = {}): EmbeddingProvider {
  return {
    kind: 'service',
    model: serviceModelId(service, choice.model),
    dimensions: choice.dimensions,
    label: `${service.label} ${choice.model}`,
    embed: async (texts, kind) => checkSize(await embedWithEndpoint({
      baseUrl: service.baseUrl,
      model: choice.model,
      apiKey: options.apiKey !== undefined ? options.apiKey : await searchKey(service.id),
      fields: service.fields?.(kind),
      batch: service.batch,
      maxChars: service.maxChars,
      fetcher: options.fetcher,
    }, service.prefix ? texts.map((text) => service.prefix![kind] + text) : texts), choice.dimensions),
  };
}

export function customProvider(custom: CustomProvider, options: { apiKey?: string | null; fetcher?: typeof fetch } = {}): EmbeddingProvider {
  return {
    kind: 'custom',
    model: customModelId(custom),
    dimensions: custom.dimensions,
    label: custom.model,
    embed: async (texts) => checkSize(await embedWithEndpoint({
      baseUrl: custom.baseUrl,
      model: custom.model,
      apiKey: options.apiKey !== undefined ? options.apiKey : await customKeyFor(custom.baseUrl),
      fetcher: options.fetcher,
    }, texts), custom.dimensions),
  };
}

/**
 * The saved key for another provider, only while it's still the address it
 * was given for. A run that started before the person switched address would
 * otherwise send the new address's key to the old one.
 */
async function customKeyFor(baseUrl: string): Promise<string | null> {
  if (readSearchSettings().custom?.baseUrl !== baseUrl) throw new SearchProviderChanged();
  return searchKey('custom');
}

/** The person chose something else while a run was using this provider. The run stops. */
export class SearchProviderChanged extends Error {
  constructor() { super('The search provider changed.'); }
}

/** The vector space a choice makes, without loading or checking anything. */
export function choiceModelId(choice: SearchChoice): string {
  if (choice.kind === 'local') return LOCAL_MODELS[choice.model].space;
  if (choice.kind === 'service') return serviceModelId(SERVICES[choice.service], choice.model);
  return customModelId(choice);
}

/** What indexes and searches this Home now, or why nothing can. */
export function resolveProvider(choice: SearchChoice = readSearchSettings().choice): ProviderResolution {
  if (choice.kind === 'service') return { provider: serviceProvider(SERVICES[choice.service], choice) };
  if (choice.kind === 'custom') return { provider: customProvider(choice) };
  const model = LOCAL_MODELS[choice.model];
  const status = localInstaller(model).status();
  if (status.phase === 'installed') return { provider: localProvider(model) };
  if (status.phase === 'unsupported') return { kind: 'local', unavailable: status.unavailable ?? 'Search by meaning can’t run on this computer.' };
  if (status.phase === 'error') return { kind: 'local', unavailable: `${model.label} couldn’t download: ${status.error}` };
  if (!localModelDownloadAllowed()) return { kind: 'local', unavailable: 'Downloading search models is turned off here.' };
  return { kind: 'local', unavailable: `${model.label} is still downloading.` };
}
