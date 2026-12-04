'use client';

import { Button } from '@/components/system/button';
import { Field } from '@/components/system/field';
import { apiErrorText } from '@/lib/api/client';
import { trpc, trpcClient } from '@/lib/trpc/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

/**
 * Where new chats put their worktrees on this computer, for every agent without a Worktree root
 * of its own (src/lib/workspaces/worktrees-folder.ts). Empty means Ri's own folder.
 */
export function WorktreesFolderSetting() {
  const client = useQueryClient();
  const settings = useQuery(trpc.worktreesFolder.settings.queryOptions());
  const [folder, setFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const data = settings.data;
  useEffect(() => {
    if (data) setFolder(data.chosen ? data.folder : '');
  }, [data]);
  if (!data) return settings.error ? <p className="text-sm text-muted-foreground">{apiErrorText(settings.error)}</p> : null;

  const saved = data.chosen ? data.folder : '';
  const save = async (next: string | null) => {
    setSaving(true);
    setError(null);
    try {
      const result = await trpcClient.worktreesFolder.set.mutate({ folder: next });
      client.setQueryData(trpc.worktreesFolder.settings.queryKey(), result);
      setFolder(result.chosen ? result.folder : '');
      toast.success(result.chosen ? `New chats put their worktrees in ${result.folder}` : 'New chats put their worktrees in Ri’s own folder');
    } catch (e) {
      setError(apiErrorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save(folder.trim() || null);
      }}
    >
      <Field
        value={folder}
        onChange={(event) => setFolder(event.target.value)}
        placeholder={data.defaultFolder}
        purpose="code"
        label="Worktrees folder"
        description="Where new chats put their worktrees, one folder for each agent. Worktrees take a lot of space, so a fast external drive works well here. Leave it empty to use Ri's own folder. Chats that already have a worktree keep it where it is, and an agent's own Worktree root, in its Setup, comes first."
        error={error ?? (data.chosen && !data.available ? "This folder isn't there. New chats won't start until you connect its drive or choose another folder." : undefined)}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" size="sm" disabled={saving || folder.trim() === saved}>
          Save
        </Button>
        {data.chosen && (
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void save(null)}>
            Use Ri&apos;s own folder
          </Button>
        )}
      </div>
    </form>
  );
}
