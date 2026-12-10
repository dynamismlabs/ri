/**
 * What indexes a Home for search: a model on the computer (EmbeddingGemma
 * unless the person picked another), a service with an API key, or another
 * OpenAI-compatible provider, chosen in Settings, Search.
 *
 * Kept in the Home's config folder, so it moves with the Home and its vectors.
 * API keys are sealed with the Home's integration key, like a connector's
 * credentials, one per service, so switching back needs no key again. They
 * never sit in this file in the clear (docs/search.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getConfigDir } from '@/lib/config/paths';
import { atomicWriteFile } from '@/lib/config/atomic-file';
import { getIntegrationSecretBox } from '@/lib/integrations/storage';
import { DEFAULT_LOCAL_MODEL, isLocalModelId, type LocalModelId } from './local/model';
import { isServiceId, type ServiceId } from './services';

/** A model of a service, or another provider's: its vector size, learned when it was saved. */
export interface RemoteModel { model: string; dimensions: number }
export interface CustomProvider extends RemoteModel { baseUrl: string }

export type SearchChoice =
  | { kind: 'local'; model: LocalModelId }
  | ({ kind: 'service'; service: ServiceId } & RemoteModel)
  | ({ kind: 'custom' } & CustomProvider);

const remote = { model: z.string().min(1), dimensions: z.number().int().positive() };
const Stored = z.object({
  version: z.literal(1),
  choice: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('local'), model: z.string() }),
    z.object({ kind: z.literal('service'), service: z.string(), ...remote }),
    z.object({ kind: z.literal('custom'), baseUrl: z.string(), ...remote }),
  ]),
  /** Sealed keys: one per service, and `custom` for another provider's (its address's only). */
  keys: z.record(z.string(), z.string()).default({}),
  /** Another provider's details, kept while something else is chosen. */
  custom: z.object({ baseUrl: z.string(), ...remote }).optional(),
});
type Stored = z.infer<typeof Stored>;

export interface SearchSettings {
  choice: SearchChoice;
  /** Which services, and whether another provider, have a key saved. */
  keys: { services: ServiceId[]; custom: boolean };
  custom?: CustomProvider;
}

function file(): string {
  return path.join(/* turbopackIgnore: true */ getConfigDir(), 'search.json');
}

function readStored(): Stored | null {
  try {
    return Stored.parse(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file(), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    console.warn('[search] settings unreadable, using the default model:', error instanceof Error ? error.message : error);
    return null;
  }
}

/** The stored choice, or the default model where it names something this Ri doesn't offer. */
function choiceOf(stored: Stored | null): SearchChoice {
  const choice = stored?.choice;
  if (choice?.kind === 'local' && isLocalModelId(choice.model)) return { kind: 'local', model: choice.model };
  if (choice?.kind === 'service' && isServiceId(choice.service)) return { kind: 'service', service: choice.service, model: choice.model, dimensions: choice.dimensions };
  if (choice?.kind === 'custom') return { kind: 'custom', baseUrl: choice.baseUrl, model: choice.model, dimensions: choice.dimensions };
  return { kind: 'local', model: DEFAULT_LOCAL_MODEL };
}

export function readSearchSettings(): SearchSettings {
  const stored = readStored();
  const keys = stored?.keys ?? {};
  return {
    choice: choiceOf(stored),
    keys: { services: Object.keys(keys).filter(isServiceId), custom: !!keys.custom },
    ...(stored?.custom ? { custom: stored.custom } : {}),
  };
}

/** The key for a service, or another provider's (`custom`), opened. Null when none is saved. */
export async function searchKey(owner: ServiceId | 'custom'): Promise<string | null> {
  const sealed = readStored()?.keys[owner];
  if (!sealed) return null;
  return (await getIntegrationSecretBox().open<{ apiKey: string }>(sealed)).apiKey;
}

/**
 * Save what indexes this Home. `apiKey`, for a service or another provider: a
 * string replaces the saved key, null removes it, undefined keeps it (for
 * another provider, only while its address stays the same: a key never goes
 * to an address it wasn't given for).
 */
export async function saveSearchChoice(choice: SearchChoice, apiKey?: string | null): Promise<void> {
  const previous = readStored();
  const keys = { ...(previous?.keys ?? {}) };
  const owner = choice.kind === 'service' ? choice.service : choice.kind === 'custom' ? 'custom' : null;
  if (owner) {
    if (apiKey === null) delete keys[owner];
    else if (typeof apiKey === 'string') keys[owner] = await getIntegrationSecretBox().seal({ apiKey });
    if (choice.kind === 'custom' && apiKey === undefined && previous?.custom?.baseUrl !== choice.baseUrl) delete keys.custom;
  }
  const custom = choice.kind === 'custom' ? { baseUrl: choice.baseUrl, model: choice.model, dimensions: choice.dimensions } : previous?.custom;
  write({ version: 1, choice, keys, ...(custom ? { custom } : {}) });
}

function write(value: Stored): void {
  atomicWriteFile(file(), JSON.stringify(value, null, 2));
  fs.chmodSync(/* turbopackIgnore: true */ file(), 0o600);
}
