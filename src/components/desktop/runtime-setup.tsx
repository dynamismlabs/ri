'use client';
import { Field } from '@/components/system/field';

import { Button } from '@/components/system/button';

import { apiErrorText } from '@/lib/api/client';
import { HARNESS_IDS, HARNESS_REGISTRY } from '@/lib/harness/registry';
import { trpcClient } from '@/lib/trpc/client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

const fields = [
  ...HARNESS_IDS.map((id) => {
    const harness = HARNESS_REGISTRY[id];
    return [harness.commandEnv, `${harness.name} executable`] as const;
  }),
  ['LOCAL_SPEECH_TO_TEXT_URL', 'Parakeet server URL'], ['GROQ_API_KEY', 'Groq API key'],
  ['POCKET_WEBHOOK_SECRET', 'Pocket webhook secret'], ['PEBBLE_WEBHOOK_SECRET', 'Pebble webhook secret'],
] as const;
const SECRETS = new Set<string>(['GROQ_API_KEY', 'POCKET_WEBHOOK_SECRET', 'PEBBLE_WEBHOOK_SECRET']);
export function RuntimeSetup() {
  const query = useQuery({ queryKey: ['service-environment'], queryFn: () => trpcClient.service.environmentGet.query({}), retry: false });
  const [patch, setPatch] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  if (!query.data) return null;
  const save = async () => {
    setSaving(true);
    try {
      await trpcClient.service.environmentPatch.mutate({body: Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value || null]))});
      setPatch({}); await query.refetch();
      toast.success('Settings saved. Restart the service after current work finishes.');
    } catch (error) { toast.error(apiErrorText(error)); }
    finally { setSaving(false); }
  };
  return <details className="rounded-lg border p-4 text-sm">
    <summary className="cursor-pointer font-medium">Runtime setup</summary>
    <div className="mt-4 space-y-3">
      <p className="text-muted-foreground">Installed tools are discovered automatically. Set an absolute executable path if a tool is missing. Optional keys are encrypted in this installation.</p>
      {fields.map(([name, label]) => {
        const secret = SECRETS.has(name);
        const configured = secret && query.data?.secrets[name as keyof typeof query.data.secrets];
        return <Field
          type={secret ? 'password' : 'text'}
          autoComplete="off"
          value={
            patch[name] ??
            (secret ? '' : String(query.data?.values[name as keyof typeof query.data.values] ?? ''))
          }
          placeholder={secret && configured ? 'Leave unchanged, or enter a replacement' : undefined}
          onChange={(event) =>
            setPatch((previous) => ({ ...previous, [name]: event.target.value }))
          }
          label={
            <>
              {label}
              {configured ? ' (configured)' : ''}
            </>
          }
          key={name}
        />;
      })}
      <p className="text-muted-foreground">Install optional local speech in Voice settings, or configure an external Parakeet service here. The webhook secrets let Pocket and Pebble send captures to this Ri. Search sets itself up in Search settings.</p>
      <Button
        disabled={saving || !Object.keys(patch).length}
        onClick={() => void save()}
        variant="primary"
        size="md"
      >Save runtime settings</Button>
    </div>
  </details>;
}
