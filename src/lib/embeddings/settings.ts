/**
 * Which model indexes a Home for search: the one Ri runs on the computer (the
 * default), or another provider the person chose in Settings, Search.
 *
 * Kept in the Home's config folder, so it moves with the Home and its vectors.
 * An API key is sealed with the Home's integration key, like a connector's
 * credentials, and never leaves this file in the clear (docs/search.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getConfigDir } from '@/lib/config/paths';
import { atomicWriteFile } from '@/lib/config/atomic-file';
import { getIntegrationSecretBox } from '@/lib/integrations/storage';

/** An OpenAI-compatible embeddings endpoint: OpenAI, Ollama, LM Studio, Gemini and others. */
export interface CustomProviderSettings {
  baseUrl: string;
  model: string;
  /** The size of its vectors, learned when it was saved. */
  dimensions: number;
}

const Stored = z.object({
  version: z.literal(1),
  provider: z.enum(['local', 'custom']),
  custom: z.object({
    baseUrl: z.string(),
    model: z.string(),
    dimensions: z.number().int().positive(),
    sealedKey: z.string().optional(),
  }).optional(),
});
type Stored = z.infer<typeof Stored>;

export interface SearchSettings {
  provider: 'local' | 'custom';
  custom?: CustomProviderSettings & { hasKey: boolean };
}

function file(): string {
  return path.join(/* turbopackIgnore: true */ getConfigDir(), 'search.json');
}

function readStored(): Stored | null {
  try {
    return Stored.parse(JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file(), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    console.warn('[search] settings unreadable, using the local model:', error instanceof Error ? error.message : error);
    return null;
  }
}

export function readSearchSettings(): SearchSettings {
  const stored = readStored();
  if (!stored || stored.provider === 'local' || !stored.custom) {
    return { provider: 'local', ...(stored?.custom ? { custom: publicCustom(stored.custom) } : {}) };
  }
  return { provider: 'custom', custom: publicCustom(stored.custom) };
}

function publicCustom(custom: NonNullable<Stored['custom']>): CustomProviderSettings & { hasKey: boolean } {
  return { baseUrl: custom.baseUrl, model: custom.model, dimensions: custom.dimensions, hasKey: !!custom.sealedKey };
}

/** The custom provider's key, opened, or null when it has none. */
export async function customProviderKey(): Promise<string | null> {
  const sealed = readStored()?.custom?.sealedKey;
  if (!sealed) return null;
  return (await getIntegrationSecretBox().open<{ apiKey: string }>(sealed)).apiKey;
}

/**
 * Use another provider. `apiKey`: a string replaces the key, null removes it,
 * undefined keeps the one saved for this same endpoint.
 */
export async function saveCustomProvider(custom: CustomProviderSettings, apiKey: string | null | undefined): Promise<void> {
  const previous = readStored()?.custom;
  const sameEndpoint = previous?.baseUrl === custom.baseUrl;
  const sealedKey = apiKey === undefined
    ? (sameEndpoint ? previous?.sealedKey : undefined)
    : apiKey === null ? undefined : await getIntegrationSecretBox().seal({ apiKey });
  write({ version: 1, provider: 'custom', custom: { ...custom, ...(sealedKey ? { sealedKey } : {}) } });
}

/** Back to the model on this computer. The other provider's details are kept for switching back. */
export function useLocalProvider(): void {
  const previous = readStored();
  write({ version: 1, provider: 'local', ...(previous?.custom ? { custom: previous.custom } : {}) });
}

function write(value: Stored): void {
  atomicWriteFile(file(), JSON.stringify(value, null, 2));
  fs.chmodSync(/* turbopackIgnore: true */ file(), 0o600);
}
