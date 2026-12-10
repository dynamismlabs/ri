/**
 * Settings, Search: how this Home searches, and what indexes it (docs/search.md).
 * The person who owns the Home sees and changes it.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { homeOwnerProcedure, router } from '@/lib/trpc/init';
import { assertPersonalCapability } from '@/lib/home/authority';
import { normalizeBaseUrl } from './custom';
import { retryLocalModel, runSearchIndex, searchIndexStatus } from './indexer';
import { localModelInstalled, removeLocalModelsExcept } from './local/install';
import { LOCAL_MODEL_IDS, LOCAL_MODELS, type LocalModelId } from './local/model';
import { customProvider, serviceProvider, stopLocalEngines, type EmbeddingProvider } from './provider';
import { SERVICE_IDS, SERVICES, type ServiceId } from './services';
import { readSearchSettings, saveSearchChoice, searchKey } from './settings';

/** A new key, null to remove the saved one, or absent to keep it. */
const apiKey = z.string().trim().max(4096).nullable().optional();

/**
 * A service or provider is saved only once it has answered, which also tells
 * Ri the size of its vectors. Its key is the one given, else the saved one.
 */
async function check(make: (key: string | null) => EmbeddingProvider, given: string | null | undefined, saved: () => Promise<string | null>): Promise<number> {
  const key = given === undefined ? await saved() : given;
  try {
    const [vector] = await make(key).embed(['Ri checking that search can use this provider.'], 'document');
    return vector.length;
  } catch (error) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message });
  }
}

/** Leave the local models: none is used now. One downloads again if chosen again. */
async function leaveLocal() {
  stopLocalEngines();
  await removeLocalModelsExcept(null);
}

export const searchIndexRouter = router({
  status: homeOwnerProcedure.query(() => searchIndexStatus()),

  /** A model on this computer. It downloads by itself if it isn't there. */
  useLocal: homeOwnerProcedure.input(z.object({ model: z.enum(LOCAL_MODEL_IDS as [LocalModelId, ...LocalModelId[]]) }).strict()).mutation(async ({ input }) => {
    assertPersonalCapability('Search by meaning');
    const model = LOCAL_MODELS[input.model];
    await saveSearchChoice({ kind: 'local', model: model.id });
    stopLocalEngines();
    // Already here (switching back): the others go now. Otherwise once it's downloaded.
    if (localModelInstalled(model)) await removeLocalModelsExcept(model);
    retryLocalModel();
    return searchIndexStatus();
  }),

  /** A service, with an API key. Its records' text goes there from now on. */
  useService: homeOwnerProcedure.input(z.object({
    service: z.enum(SERVICE_IDS as [ServiceId, ...ServiceId[]]),
    model: z.string().trim().min(1).max(200).optional(),
    apiKey,
  }).strict()).mutation(async ({ input }) => {
    assertPersonalCapability('Search by meaning');
    const service = SERVICES[input.service];
    const model = input.model ?? service.models[0].id;
    if (!service.models.some((offered) => offered.id === model)) throw new TRPCError({ code: 'BAD_REQUEST', message: `${service.label} doesn’t offer ${model} here.` });
    const given = input.apiKey === undefined ? undefined : input.apiKey || null;
    if (given === undefined && !readSearchSettings().keys.services.includes(service.id)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `Enter your ${service.label} API key.` });
    }
    const dimensions = await check((key) => serviceProvider(service, { model, dimensions: 0 }, { apiKey: key }), given, () => searchKey(service.id));
    await saveSearchChoice({ kind: 'service', service: service.id, model, dimensions }, given);
    await leaveLocal();
    void runSearchIndex();
    return searchIndexStatus();
  }),

  /** Another provider: any OpenAI-compatible embeddings endpoint. */
  useCustom: homeOwnerProcedure.input(z.object({
    baseUrl: z.string().min(1).max(2048),
    model: z.string().trim().min(1).max(200),
    apiKey,
  }).strict()).mutation(async ({ input }) => {
    assertPersonalCapability('Search by meaning');
    let baseUrl: string;
    try { baseUrl = normalizeBaseUrl(input.baseUrl); }
    catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
    // A saved key is kept only for the address it was given for.
    const sameAddress = readSearchSettings().custom?.baseUrl === baseUrl;
    const given = input.apiKey === undefined ? (sameAddress ? undefined : null) : input.apiKey || null;
    const dimensions = await check((key) => customProvider({ baseUrl, model: input.model, dimensions: 0 }, { apiKey: key }), given, () => searchKey('custom'));
    await saveSearchChoice({ kind: 'custom', baseUrl, model: input.model, dimensions }, given);
    await leaveLocal();
    void runSearchIndex();
    return searchIndexStatus();
  }),

  /** Try again now: the model download, or indexing after a provider error. */
  retry: homeOwnerProcedure.mutation(async () => {
    assertPersonalCapability('Search by meaning');
    retryLocalModel();
    return searchIndexStatus();
  }),
});
