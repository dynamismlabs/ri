'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Cloud, Laptop, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/system/button';
import { Callout } from '@/components/system/callout';
import { Card } from '@/components/system/card';
import { ChoiceGroup, ChoiceRow } from '@/components/system/choice-row';
import { Field } from '@/components/system/field';
import { trpc } from '@/lib/trpc/client';
import { LOCAL_MODEL_BYTES, LOCAL_MODEL_LABEL, LOCAL_MODEL_TERMS } from '@/lib/embeddings/local/model';
import type { SearchIndexStatus } from '@/lib/embeddings/indexer';

const mb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;
const count = (value: number) => value.toLocaleString();

/** How search works in this Ri, and which model indexes it (docs/search.md). */
export function SearchSection() {
  const client = useQueryClient();
  const options = trpc.searchIndex.status.queryOptions();
  const { data: status, error } = useQuery({
    ...options,
    // Quick while something is changing, slow once it's settled.
    refetchInterval: (query) => (busy(query.state.data) ? 2000 : 15_000),
  });
  const settle = (next: SearchIndexStatus) => client.setQueryData(options.queryKey, next);
  const useLocal = useMutation(trpc.searchIndex.useLocal.mutationOptions({ onSuccess: settle, onError: (e) => toast.error(e.message) }));
  const retry = useMutation(trpc.searchIndex.retry.mutationOptions({ onSuccess: settle, onError: (e) => toast.error(e.message) }));
  const [choice, setChoice] = useState<'local' | 'custom' | null>(null);
  useEffect(() => { if (status) setChoice((current) => current ?? status.provider); }, [status]);

  if (error) return <p className="text-sm text-muted-foreground">Search settings are managed by the owner of this Ri.</p>;
  if (!status || !choice) return <p className="text-sm text-muted-foreground">Checking search…</p>;
  if (status.team) return <p className="text-sm text-muted-foreground">A team searches by keyword. Search by meaning runs in each person’s own Ri.</p>;

  const choose = (value: 'local' | 'custom') => {
    setChoice(value);
    if (value === 'local' && status.provider !== 'local') useLocal.mutate();
  };
  const unsupported = status.install?.phase === 'unsupported';

  return (
    <div className="@container space-y-5">
      <SearchStatus status={status} retrying={retry.isPending} onRetry={() => retry.mutate()} />

      <section className="space-y-2" aria-labelledby="search-provider-label">
        <div>
          <h3 id="search-provider-label" className="text-sm font-medium">What indexes your records</h3>
          <p className="text-xs text-muted-foreground">Switching indexes every record again in the background. Keyword search works the whole time.</p>
        </div>
        <ChoiceGroup asChild name="search-provider" value={choice} disabled={useLocal.isPending} onValueChange={(value) => choose(value as 'local' | 'custom')}>
          <div role="group" aria-labelledby="search-provider-label" className="-mx-2 space-y-0.5">
            <ChoiceRow selection="radio" value="local" density="compact" surface="plain" className="flex items-start gap-2.5">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground"><Laptop size={13} aria-hidden />On this computer</span>
                <span className="mt-0.5 block text-[11px] leading-normal text-muted-foreground">
                  {unsupported
                    ? status.install?.unavailable
                    : `${LOCAL_MODEL_LABEL}, a ${mb(LOCAL_MODEL_BYTES)} model from Google, runs here. Your records stay on this computer, and it costs nothing.`}
                </span>
              </span>
            </ChoiceRow>
            <div>
              <ChoiceRow selection="radio" value="custom" density="compact" surface="plain" className="flex items-start gap-2.5">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground"><Cloud size={13} aria-hidden />Another provider</span>
                  <span className="mt-0.5 block text-[11px] leading-normal text-muted-foreground">Any service with the OpenAI embeddings API, like OpenAI, Ollama or LM Studio. Each record’s text is sent to it to be indexed.</span>
                </span>
              </ChoiceRow>
              {choice === 'custom' && <div className="pb-2 pl-8 pr-2 pt-1"><CustomProviderForm status={status} onSaved={settle} /></div>}
            </div>
          </div>
        </ChoiceGroup>
      </section>

      <p className="text-[11px] text-muted-foreground">
        The model on this computer is <a className="underline" href={LOCAL_MODEL_TERMS} target="_blank" rel="noreferrer">Google’s EmbeddingGemma, under the Gemma Terms of Use</a>. It downloads by itself the first time Ri starts and is kept out of backups.
      </p>
    </div>
  );
}

function busy(status: SearchIndexStatus | undefined): boolean {
  if (!status) return true;
  return status.remaining !== null || status.install?.phase === 'downloading' || status.install?.phase === 'verifying' || (status.mode === 'keywords' && !status.install?.error && status.install?.phase !== 'unsupported');
}

function SearchStatus({ status, retrying, onRetry }: { status: SearchIndexStatus; retrying: boolean; onRetry: () => void }) {
  const install = status.install;
  const downloading = install?.phase === 'downloading' || install?.phase === 'verifying';
  const failed = !!install?.error || (status.mode === 'meaning' && !!status.reason);
  if (status.mode === 'meaning') {
    return (
      <Card padding="lg" className="space-y-1.5" role="status">
        <p className="flex items-center gap-2 text-sm font-medium"><CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400" aria-hidden />Search finds records by meaning and by keyword</p>
        <p className="text-xs text-muted-foreground">
          {status.remaining
            ? `Indexing with ${status.label}: ${count(status.remaining)} left. Records already indexed are searched by meaning now.`
            : `${count(status.indexed)} records indexed with ${status.label}. New and changed ones are indexed within seconds.`}
        </p>
        {failed && <Callout as="p" padding="sm" tone="warning" className="flex items-start gap-2"><AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden />{status.reason}</Callout>}
        {failed && <Button size="sm" variant="secondary" disabled={retrying} onClick={onRetry}>Try again</Button>}
      </Card>
    );
  }
  return (
    <Card padding="lg" className="space-y-2" role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        {downloading ? <Loader2 size={15} className="animate-spin text-muted-foreground" aria-hidden /> : <AlertCircle size={15} className="text-muted-foreground" aria-hidden />}
        Search finds records by keyword for now
      </p>
      <p className="text-xs text-muted-foreground">{status.reason}</p>
      {downloading && install && (
        <div className="space-y-1">
          <progress className="h-2 w-full" value={install.downloadedBytes} max={install.totalBytes} aria-label="Search model download" />
          <p className="text-[11px] text-muted-foreground">{install.phase === 'verifying' ? 'Checking the download' : `${mb(install.downloadedBytes)} of ${mb(install.totalBytes)}`}</p>
        </div>
      )}
      {failed && <Button size="sm" variant="secondary" disabled={retrying} onClick={onRetry}>Try again</Button>}
    </Card>
  );
}

function CustomProviderForm({ status, onSaved }: { status: SearchIndexStatus; onSaved: (status: SearchIndexStatus) => void }) {
  const saved = status.custom;
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? '');
  const [model, setModel] = useState(saved?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const save = useMutation(trpc.searchIndex.useCustom.mutationOptions({
    onSuccess: (next) => { setApiKey(''); onSaved(next); toast.success('Search uses this provider now. Indexing your records again.'); },
  }));
  const keepsKey = !!saved?.hasKey && saved.baseUrl === baseUrl.trim().replace(/\/+$/, '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ baseUrl, model, ...(apiKey ? { apiKey } : keepsKey ? {} : { apiKey: null }) });
  };
  const active = status.provider === 'custom';
  return (
    <form onSubmit={submit} className="space-y-2" aria-label="Another search provider">
      <div className="grid grid-cols-1 gap-2 @lg:grid-cols-2">
        <Field id="search-provider-url" label="Address" purpose="code" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" autoComplete="off" />
        <Field id="search-provider-model" label="Model" purpose="code" value={model} onChange={(e) => setModel(e.target.value)} placeholder="text-embedding-3-small" autoComplete="off" />
        <Field
          id="search-provider-key"
          className="@lg:col-span-2"
          label="API key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={keepsKey ? 'Saved. Enter a new one to replace it' : 'Leave empty for a server on your network, like Ollama'}
        />
      </div>
      {save.error && <Callout as="p" padding="sm" tone="warning" role="alert" className="flex items-start gap-2"><AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden />{save.error.message}</Callout>}
      <Button type="submit" size="sm" variant={active ? 'secondary' : 'primary'} disabled={save.isPending || !baseUrl.trim() || !model.trim()}>
        {save.isPending ? 'Checking the provider…' : active ? 'Save changes' : 'Use this provider'}
      </Button>
    </form>
  );
}
