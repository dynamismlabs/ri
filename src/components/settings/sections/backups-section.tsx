'use client';

import { useId, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, Eye, EyeOff, FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/system/button';
import { Callout } from '@/components/system/callout';
import { ChoiceGroup, ChoiceRow } from '@/components/system/choice-row';
import { Field } from '@/components/system/field';
import { InlineAction } from '@/components/system/inline-action';
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/system/select';
import { SelectField } from '@/components/system/select-field';
import { StatusBadge } from '@/components/system/status-badge';
import { Tip } from '@/components/ui/tip';
import { DOCS_URL } from '@/constants/app';
import { apiErrorText } from '@/lib/api/client';
import { clientIsHost } from '@/lib/api/fs';
import type { PlaceSuggestion } from '@/lib/backups/places';
import type { BackupOverview } from '@/lib/backups/schedule';
import { detectClientPlatform, revealLabel } from '@/lib/client/deep-links';
import { rpcOptions } from '@/lib/trpc/request-options';
import { trpc, trpcClient } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { backupSize, backupStatusLine, backupWhen, backupWhenTitle, keepChoices, matchingPlace, type BackupTone } from './backups-presentation';

const OTHER = 'other';
const CLOUD_GUIDE = `${DOCS_URL}/guides/cloud-backups`;
/** How long to keep looking quickly after starting a run, before its process has marked itself running. */
const STARTING_MS = 15_000;

type Started = { at: number; kind: 'backup' | 'check' };

/**
 * A run this page started whose process hasn't marked itself running yet,
 * nor finished. A small Home can finish between two looks, so a newer
 * attempt or check also ends it.
 */
function stillStarting(started: Started | null, data: BackupOverview | undefined, now = Date.now()): boolean {
  if (!started || !data || data.running || now - started.at > STARTING_MS) return false;
  const since = started.at - 2000;
  if (started.kind === 'backup') return !(data.lastAttempt && Date.parse(data.lastAttempt.startedAt) >= since);
  return !data.backups.some((b) => b.check && Date.parse(b.check.at) >= since);
}

const TONE_TEXT: Record<BackupTone, string> = {
  neutral: 'text-foreground',
  success: 'text-foreground',
  warning: 'text-foreground',
  danger: 'text-destructive',
};

/**
 * Settings, Backups (docs/backups.md): whether backups are working, where
 * they go, how many to keep, the recovery key that opens their secrets, the
 * after-backup command for cloud storage, and the backups themselves, each
 * with a check that proves it would restore. The runs happen in their own
 * process on the computer running Ri, so this only reads and starts them.
 */
export function BackupsSection() {
  const client = useQueryClient();
  const [started, setStarted] = useState<Started | null>(null);
  const overviewKey = trpc.backups.overview.queryKey();
  const overview = useQuery(trpc.backups.overview.queryOptions(undefined, {
    // Quick while something runs (or was just started), so the line and the list follow it.
    refetchInterval: (query) => (query.state.data?.running || stillStarting(started, query.state.data) ? 2000 : 30_000),
  }));
  const places = useQuery(trpc.backups.places.queryOptions(undefined, { staleTime: 60_000 }));
  const data = overview.data;
  if (!data) return <p className="text-sm text-muted-foreground">{overview.error ? apiErrorText(overview.error) : 'Checking backups…'}</p>;

  const saved = (next: BackupOverview) => client.setQueryData(overviewKey, next);
  const kicked = (kind: Started['kind']) => {
    setStarted({ at: Date.now(), kind });
    void client.invalidateQueries({ queryKey: overviewKey });
  };
  const starting = stillStarting(started, data) ? started!.kind : null;

  return (
    <div className="@container space-y-7 text-sm">
      <BackupStatus overview={data} places={places.data} starting={starting} onStarted={() => kicked('backup')} onSaved={saved} />
      <PlacePicker overview={data} places={places.data} onSaved={saved} />
      <KeepSetting overview={data} onSaved={saved} />
      <RecoveryKey />
      <CloudStorage overview={data} onSaved={saved} />
      <BackupList overview={data} starting={starting} onStarted={() => kicked('check')} />
    </div>
  );
}

function BackupStatus({ overview, places, starting, onStarted, onSaved }: {
  overview: BackupOverview;
  places: PlaceSuggestion[] | undefined;
  starting: Started['kind'] | null;
  onStarted: () => void;
  onSaved: (next: BackupOverview) => void;
}) {
  const [busy, setBusy] = useState(false);
  const line = backupStatusLine(overview, places);
  const host = clientIsHost();
  const running = !!overview.running || !!starting;

  const backUpNow = async () => {
    setBusy(true);
    try {
      await trpcClient.backups.backUpNow.mutate();
      onStarted();
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(false);
    }
  };
  const keepHere = async () => {
    setBusy(true);
    try {
      onSaved(await trpcClient.backups.setPlace.mutate({ folder: null }));
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p role="status" className={cn('leading-relaxed', TONE_TEXT[line.tone])}>{starting === 'backup' ? 'Starting a backup.' : starting === 'check' ? 'Starting the check.' : line.text}</p>
      {overview.isDefaultPlace && (
        <Callout tone="warning" padding="md" className="space-y-2">
          <p>Your backups stay on this computer. If its disk dies, they go with it. Choose a place below, like a cloud drive or an external drive.</p>
          {!overview.placeChosen && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void keepHere()}>Keep them on this computer</Button>
          )}
        </Callout>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" disabled={busy || running} onClick={() => void backUpNow()}>
          {overview.running?.kind === 'backup' || starting === 'backup' ? 'Backing up…' : 'Back up now'}
        </Button>
        {host && overview.backups.length > 0 && <RevealButton label={revealLabel(detectClientPlatform())} />}
      </div>
    </div>
  );
}

/** Opens the place, or one backup there, in the file manager of the computer running Ri. */
function RevealButton({ name, label, compact }: { name?: string; label: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const reveal = async () => {
    setBusy(true);
    try {
      await trpcClient.backups.reveal.mutate(name ? { name } : {}, rpcOptions({ headers: { 'x-ri-host': '1' } }));
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(false);
    }
  };
  if (compact) {
    return (
      <Tip label={label}>
        <Button variant="ghost" size="sm" aria-label={label} disabled={busy} onClick={() => void reveal()}>
          <FolderOpen aria-hidden />
        </Button>
      </Tip>
    );
  }
  return (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void reveal()}>
      <FolderOpen aria-hidden />
      {label}
    </Button>
  );
}

function SectionTitle({ id, title, children }: { id?: string; title: string; children?: ReactNode }) {
  return (
    <div className="space-y-1">
      <h3 id={id} className="text-sm font-medium">{title}</h3>
      {children && <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

function PlacePicker({ overview, places, onSaved }: {
  overview: BackupOverview;
  places: PlaceSuggestion[] | undefined;
  onSaved: (next: BackupOverview) => void;
}) {
  const id = useId();
  const current = overview.isDefaultPlace ? places?.find((p) => p.kind === 'this-computer') ?? null : matchingPlace(overview.place, places);
  const savedChoice = current ? current.path : OTHER;
  const [choice, setChoice] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = choice ?? savedChoice;
  const otherFolder = folder ?? (current ? '' : overview.place);

  const save = async (next: string | null, label: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await trpcClient.backups.setPlace.mutate({ folder: next });
      onSaved(result);
      setChoice(null);
      setFolder(null);
      toast.success(`Backups now go to ${label}`);
    } catch (e) {
      setError(apiErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const choose = (value: string) => {
    setChoice(value);
    setError(null);
    if (value === OTHER) return;
    const place = places?.find((p) => p.path === value);
    if (!place || value === savedChoice) {
      setChoice(null);
      return;
    }
    void save(place.kind === 'this-computer' ? null : place.path, place.kind === 'this-computer' ? 'this computer' : place.label);
  };

  return (
    <section className="space-y-3" aria-labelledby={`${id}-title`}>
      <SectionTitle id={`${id}-title`} title="Where backups go">
        Somewhere other than this computer survives it dying. A cloud drive keeps a copy online, and a drive or a network share works too.
      </SectionTitle>
      {!places && <p className="text-xs text-muted-foreground">Looking for places…</p>}
      {places && (
        <ChoiceGroup asChild name="backup-place" value={shown} disabled={busy} onValueChange={choose}>
          <div role="radiogroup" aria-labelledby={`${id}-title`} className="-mx-2 space-y-0.5">
            {places.map((place) => (
              <ChoiceRow
                key={place.path}
                selection="radio"
                density="compact"
                surface="plain"
                value={place.path}
                selected={shown === place.path}
                title={place.label}
                description={place.offComputer ? <span className="break-all">{place.path}</span> : "On this computer's own disk. It won't survive this computer dying."}
              />
            ))}
            <ChoiceRow selection="radio" density="compact" surface="plain" value={OTHER} selected={shown === OTHER} title="Another folder" description="A folder you choose, like a network share." />
          </div>
        </ChoiceGroup>
      )}
      {shown === OTHER && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const next = otherFolder.trim();
            if (!next) {
              setError('Give the full path to a folder.');
              return;
            }
            void save(next, next);
          }}
        >
          <Field
            value={otherFolder}
            onChange={(event) => {
              setFolder(event.target.value);
              setError(null);
            }}
            purpose="code"
            label="Folder"
            placeholder="/Volumes/Backup/Ri Backups"
            description="The full path to a folder on the computer running Ri. Ri makes it if its parent is there."
            error={error ?? undefined}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={busy || !otherFolder.trim() || otherFolder.trim() === overview.place}>Save</Button>
        </form>
      )}
      {shown !== OTHER && error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

function KeepSetting({ overview, onSaved }: { overview: BackupOverview; onSaved: (next: BackupOverview) => void }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const change = async (value: string) => {
    setBusy(true);
    try {
      onSaved(await trpcClient.backups.setKeep.mutate({ keep: Number(value) }));
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h3 className="text-sm font-medium"><label htmlFor={`${id}-keep`}>Keep</label></h3>
        <p id={`${id}-keep-help`} className="text-xs text-muted-foreground">Ri makes one a night and removes the oldest past this many.</p>
      </div>
      <Select value={String(overview.keep)} onValueChange={(value) => void change(value)} disabled={busy}>
        <SelectField id={`${id}-keep`} aria-describedby={`${id}-keep-help`} className="w-fit">
          <SelectValue />
        </SelectField>
        <SelectContent>
          {keepChoices(overview.keep).map((n) => <SelectItem key={n} value={String(n)}>{n} backups</SelectItem>)}
        </SelectContent>
      </Select>
    </section>
  );
}

function RecoveryKey() {
  const id = useId();
  const client = useQueryClient();
  const [shown, setShown] = useState(false);
  const key = useQuery(trpc.backups.recoveryKey.queryOptions(undefined, { enabled: shown, staleTime: Infinity }));
  const copy = async () => {
    try {
      const value = key.data?.key ?? (await client.fetchQuery(trpc.backups.recoveryKey.queryOptions(undefined, { staleTime: Infinity }))).key;
      await navigator.clipboard.writeText(value);
      toast.success('Recovery key copied');
    } catch (error) {
      toast.error(apiErrorText(error));
    }
  };
  return (
    <section className="space-y-3" aria-labelledby={`${id}-title`}>
      <SectionTitle id={`${id}-title`} title="Recovery key">
        Each backup locks your Connectors, paired devices and teams with this key. You need it to bring them back when you restore. Without it, everything else still restores and you reconnect them. Save it in a password manager, somewhere other than this computer.
      </SectionTitle>
      <div className="ri-backups-key flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs" aria-live="polite">
          {shown ? (key.data?.key ?? (key.error ? apiErrorText(key.error) : 'Loading…')) : '••••-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••-••••'}
        </code>
        <div className="flex gap-1">
          <Button variant="secondary" size="sm" onClick={() => setShown((v) => !v)}>
            {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {shown ? 'Hide' : 'Show'}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void copy()}>
            <Copy aria-hidden />
            Copy
          </Button>
        </div>
      </div>
    </section>
  );
}

function CloudStorage({ overview, onSaved }: { overview: BackupOverview; onSaved: (next: BackupOverview) => void }) {
  const id = useId();
  const [open, setOpen] = useState(!!overview.after);
  const [command, setCommand] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = command ?? overview.after ?? '';
  const save = async (next: string | null) => {
    setBusy(true);
    try {
      onSaved(await trpcClient.backups.setAfter.mutate({ command: next }));
      setCommand(null);
      toast.success(next ? 'Saved. It runs after the next backup.' : 'Nothing runs after a backup now.');
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3">
      <InlineAction
        type="button"
        purpose="label"
        className="flex items-center gap-1.5"
        aria-expanded={open}
        aria-controls={`${id}-cloud`}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight aria-hidden className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-90')} />
        Cloud storage
        {overview.after && <StatusBadge tone="success" className="ml-1">On</StatusBadge>}
      </InlineAction>
      {open && (
        <form
          id={`${id}-cloud`}
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save(value.trim() || null);
          }}
        >
          <p className="text-xs leading-relaxed text-muted-foreground">
            To send each backup to Backblaze, Cloudflare R2, Amazon S3 or another computer, run a command after it. Ri gives the command the new backup&apos;s folder as <code>{'RI_BACKUP_DIR'}</code>. If it fails, the backup counts as failed and Ri tells you.{' '}
            <a href={CLOUD_GUIDE} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">Send backups to cloud storage</a> walks through each one, or ask your agent to set it up.
          </p>
          <Field
            value={value}
            onChange={(event) => setCommand(event.target.value)}
            purpose="code"
            label="After each backup, run"
            placeholder='rclone sync "$RI_BACKUP_PLACE" b2:my-bucket/ri-backups'
          />
          <div className="flex gap-2">
            <Button type="submit" variant="secondary" size="sm" disabled={busy || value.trim() === (overview.after ?? '')}>Save</Button>
            {overview.after && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void save(null)}>Stop running it</Button>}
          </div>
        </form>
      )}
    </section>
  );
}

function BackupList({ overview, starting, onStarted }: { overview: BackupOverview; starting: Started['kind'] | null; onStarted: () => void }) {
  const id = useId();
  const host = clientIsHost();
  const [busy, setBusy] = useState<string | null>(null);
  const check = async (name: string) => {
    setBusy(name);
    try {
      await trpcClient.backups.check.mutate({ name });
      onStarted();
    } catch (error) {
      toast.error(apiErrorText(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="space-y-3" aria-labelledby={`${id}-title`}>
      <SectionTitle id={`${id}-title`} title="Backups">
        Check reads a backup back and proves it would restore, without changing anything.
      </SectionTitle>
      {overview.backups.length === 0 ? (
        <p className="text-xs text-muted-foreground">None here yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {overview.backups.map((backup) => {
            const checking = overview.running?.kind === 'check' && overview.running.target === backup.name;
            return (
              <li key={backup.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{backupWhenTitle(backup.createdAt)}</p>
                  <p className="text-xs text-muted-foreground">
                    {backupSize(backup.totalBytes)}
                    {backup.check && (backup.check.ok
                      ? <span className="text-foreground"> · Checked {backupWhen(backup.check.at)}, it would restore</span>
                      : <span className="text-destructive"> · Check found a problem: {backup.check.problems[0]}</span>)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {host && <RevealButton name={backup.name} label={revealLabel(detectClientPlatform())} compact />}
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!!overview.running || !!starting || busy !== null}
                    onClick={() => void check(backup.name)}
                  >
                    {checking ? 'Checking…' : 'Check'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
