import type Database from 'better-sqlite3';

/**
 * Moving chat pads to their workstream (docs/scratchpad.md, "A workstream's
 * pad").
 *
 * A chat's scratchpad used to live on each chat tab (`chat_sessions.scratch_pad`).
 * It belongs to the workstream now (`executions.scratch_pad`), so every tab
 * shows the same one. At boot, `moveChatPadsToWorkstreams` moves whatever an
 * older version left on a chat into its workstream's pad and clears it there,
 * so nothing anyone wrote is lost and the old column empties itself.
 *
 * Raw handle only, like the other boot steps in `db/index.ts`: no queries.ts,
 * no getDb(). Retire with the old column at the next baseline squash.
 */

export interface ChatPad {
  /** The chat tab's name, shown above its part when a workstream had several. */
  label: string | null;
  pad: string;
}

/** Between two parts of a merged pad. The bold tab name opening each part marks the seam (the pad's editor has no rules). */
const PART_BREAK = '\n\n';

export function hasText(pad: string | null | undefined): pad is string {
  return !!pad && pad.trim() !== '';
}

/**
 * One workstream's pad from what it already holds and its chats' pads, in tab
 * order. A single chat pad moves as it is. Several each get their tab's name
 * above them in bold, so the merged pad still says where each part came from.
 */
export function mergeChatPads(existing: string | null, pads: readonly ChatPad[]): string | null {
  const written = pads.filter((p) => hasText(p.pad));
  const labelled = written.length > 1;
  const parts = written.map((p) =>
    labelled ? `**${p.label?.trim() || 'Untitled chat'}**\n\n${p.pad}` : p.pad,
  );
  if (hasText(existing)) parts.unshift(existing);
  return parts.length ? parts.join(PART_BREAK) : existing;
}

interface ChatPadRow extends ChatPad {
  id: string;
  executionId: string | null;
}

/**
 * Move every pad left on a chat into its workstream's pad, then clear the
 * chat's. Cheap when there's nothing to move (one scan of `chat_sessions`,
 * a few thousand small rows), which is every boot after the first. A pad on a
 * chat with no workstream (none exist: only execution chats ever showed one)
 * stays where it is, unread.
 */
export function moveChatPadsToWorkstreams(sqlite: Database.Database): void {
  const rows = sqlite
    .prepare(
      `SELECT id, execution_id AS executionId, label, scratch_pad AS pad
       FROM chat_sessions
       WHERE scratch_pad IS NOT NULL AND execution_id IS NOT NULL
       ORDER BY created_at, id`,
    )
    .all() as ChatPadRow[];
  if (rows.length === 0) return;

  const byWorkstream = new Map<string, ChatPadRow[]>();
  for (const row of rows) {
    const list = byWorkstream.get(row.executionId!) ?? [];
    list.push(row);
    byWorkstream.set(row.executionId!, list);
  }

  const read = sqlite.prepare(`SELECT scratch_pad AS pad FROM executions WHERE id = ?`);
  const write = sqlite.prepare(`UPDATE executions SET scratch_pad = ? WHERE id = ?`);
  const clear = sqlite.prepare(`UPDATE chat_sessions SET scratch_pad = NULL WHERE id = ?`);
  sqlite.transaction(() => {
    for (const [executionId, pads] of byWorkstream) {
      const existing = (read.get(executionId) as { pad: string | null } | undefined)?.pad ?? null;
      const merged = mergeChatPads(existing, pads);
      if (merged !== existing) write.run(merged, executionId);
    }
    for (const row of rows) clear.run(row.id);
  })();
}
