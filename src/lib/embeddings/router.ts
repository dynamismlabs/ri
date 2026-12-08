/**
 * Settings, Search: how this Home searches, and which model indexes it
 * (docs/search.md). The person who owns the Home sees and changes it.
 */
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { homeOwnerProcedure, router } from '@/lib/trpc/init';
import { assertPersonalCapability } from '@/lib/home/authority';
import { embedWithEndpoint, normalizeBaseUrl } from './custom';
import { retryLocalModel, runSearchIndex, searchIndexStatus } from './indexer';
import { localEngine, localInstaller } from './provider';
import { customProviderKey, readSearchSettings, saveCustomProvider, useLocalProvider } from './settings';

const customInput = z.object({
  baseUrl: z.string().min(1).max(2048),
  model: z.string().trim().min(1).max(200),
  /** A new key, null to remove the saved one, or absent to keep it (same address only). */
  apiKey: z.string().trim().max(4096).nullable().optional(),
}).strict();

/** A provider is saved only once it has answered, which also tells Ri its vector size. */
async function checkCustomProvider(input: z.infer<typeof customInput>) {
  let baseUrl: string;
  try { baseUrl = normalizeBaseUrl(input.baseUrl); }
  catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
  const saved = readSearchSettings().custom;
  const apiKey = input.apiKey === undefined
    ? (saved?.baseUrl === baseUrl ? await customProviderKey() : null)
    : input.apiKey || null;
  try {
    const [vector] = await embedWithEndpoint({ baseUrl, model: input.model, apiKey }, ['Ri checking that search can use this provider.']);
    return { baseUrl, model: input.model, dimensions: vector.length, apiKey: input.apiKey === undefined ? undefined : input.apiKey || null };
  } catch (error) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message });
  }
}

export const searchIndexRouter = router({
  status: homeOwnerProcedure.query(() => searchIndexStatus()),

  /** Back to the model on this computer. It downloads itself if it isn't there. */
  useLocal: homeOwnerProcedure.mutation(async () => {
    assertPersonalCapability('Search by meaning');
    useLocalProvider();
    retryLocalModel();
    return searchIndexStatus();
  }),

  /** Another provider. Its records' text goes there from now on. */
  useCustom: homeOwnerProcedure.input(customInput).mutation(async ({ input }) => {
    assertPersonalCapability('Search by meaning');
    const checked = await checkCustomProvider(input);
    await saveCustomProvider({ baseUrl: checked.baseUrl, model: checked.model, dimensions: checked.dimensions }, checked.apiKey);
    // The local model isn't used now. Its 210 MB comes back if the person switches back.
    localEngine().stop();
    await localInstaller().remove();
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
