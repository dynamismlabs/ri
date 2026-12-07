/**
 * Update finishes by itself (docs/personal-apps.md "Updates"). When the person changed an app and the
 * catalog's update conflicts with their changes, Update opens a change, records the update's commit
 * on it and asks the builder chat to merge there. The person already asked for the update, so once
 * a turn of that builder chat finishes with the update merged and committed, Ri applies the change
 * through the kit's safe-change command, as Apply change does. Its checks still decide: when they
 * fail, nothing changes and the change waits for the builder's fix, which is applied the same way.
 */
import { getAppSource, getChatSession } from '@/lib/db/queries';
import { processState } from '@/lib/process-state';
import { onTurnFinished } from '@/lib/sessions/turn-finished';
import { applyChange, git, latestAppJob, type AppJob } from './builder';

/** The change commit last applied for each app, so a later turn that changed nothing doesn't run the same checks again. */
const attempted = processState('apps.update-apply.attempted', () => new Map<string, string>());

/** Apply an update's change once it includes the update and has nothing uncommitted. Null when it isn't ready, or was already tried. */
export async function applyMergedUpdate(sourceId: string): Promise<AppJob | null> {
  const source = getAppSource(sourceId);
  if (!source?.changeUpdateCommit || !source.changeFolder || !source.changeBranch || source.removedAt) return null;
  if (latestAppJob(source.id)?.state === 'running') return null;
  try { await git(source.changeFolder, ['merge-base', '--is-ancestor', source.changeUpdateCommit, 'HEAD']); }
  catch { return null; }
  // A merge still in progress, or edits not committed yet: the builder isn't done.
  if ((await git(source.changeFolder, ['status', '--porcelain'])).stdout.trim()) return null;
  const head = (await git(source.changeFolder, ['rev-parse', 'HEAD'])).stdout.trim();
  if (attempted.get(source.id) === head) return null;
  attempted.set(source.id, head);
  return applyChange(source.id);
}

onTurnFinished('apps.update-apply', async (chatSessionId) => {
  const session = getChatSession(chatSessionId);
  if (session?.surfaceKind !== 'app-builder' || !session.surfaceRef) return;
  await applyMergedUpdate(session.surfaceRef);
});
