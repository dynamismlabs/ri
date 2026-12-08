/**
 * The agent's plan: its own to-do list, as agentex reports it (`plan` events,
 * agentex 0.0.57+, with `ProviderConfig.planTools` on). Each event carries the
 * whole current list, stored as one `system` row whose content is `plan`. The
 * transcript never shows those rows: the plan box at the end of the chat does
 * (components/chat-ui/activity/plan-box.tsx).
 *
 * Client-safe: no agentex import, so the browser can decode stored rows.
 */

/** `chat_events.content` of a stored plan row (`source: 'system'`). */
export const PLAN_EVENT_CONTENT = 'plan';

export type PlanStepStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export interface PlanStep {
  /** Stable within one plan: the harness's id, else the step's position. */
  id: string;
  title: string;
  /** Present-tense label while the step runs, when the harness has one. */
  activeTitle: string | null;
  status: PlanStepStatus;
}

export interface PlanSnapshot {
  /** When this version of the plan was written. */
  at: string;
  steps: PlanStep[];
  explanation: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

const STATUSES: ReadonlySet<string> = new Set(['pending', 'in_progress', 'completed', 'cancelled']);

/** The steps a stored plan row carries (the whole agentex event, or the DTO's trimmed `{ steps, explanation }`). */
export function decodePlan(raw: unknown): Omit<PlanSnapshot, 'at'> | null {
  const record = asRecord(raw);
  if (!record || !Array.isArray(record.steps)) return null;
  const steps: PlanStep[] = [];
  for (const item of record.steps) {
    const step = asRecord(item);
    const title = text(step?.title);
    if (!step || !title) continue;
    steps.push({
      id: text(step.id) ?? String(steps.length + 1),
      title,
      activeTitle: text(step.activeTitle),
      status: typeof step.status === 'string' && STATUSES.has(step.status) ? step.status as PlanStepStatus : 'pending',
    });
  }
  return { steps, explanation: text(record.explanation) };
}

/** Whether a row is a stored plan. */
export function isPlanRow(row: { source: string; content: string | null }): boolean {
  return row.source === 'system' && row.content === PLAN_EVENT_CONTENT;
}

/** Plan rows → snapshots, oldest first. Rows that hold no plan are skipped. */
export function planSnapshots(rows: readonly { source: string; content: string | null; createdAt: string; raw?: unknown }[]): PlanSnapshot[] {
  const out: PlanSnapshot[] = [];
  for (const row of rows) {
    if (!isPlanRow(row)) continue;
    const plan = decodePlan(row.raw);
    if (plan) out.push({ at: row.createdAt, ...plan });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** Whether any step is still to do or under way. A plan with none left is finished. */
export function planIsOpen(plan: Pick<PlanSnapshot, 'steps'> | null): boolean {
  return !!plan && plan.steps.some((step) => step.status === 'pending' || step.status === 'in_progress');
}

/** "3 of 5 steps done": the row's readable content, for search and logs. */
export function planSummary(steps: readonly PlanStep[]): string {
  const done = steps.filter((step) => step.status === 'completed').length;
  return `${done} of ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} done`;
}

/**
 * The step a piece of work belongs to: the one in progress when it started,
 * in the latest plan written by then. A reviewer started during "Review the
 * fix" stays under that step after the agent moves on. Falls back to the
 * step in progress now, else null (listed after the steps).
 */
export function stepForWork(history: readonly PlanSnapshot[], startedAt: string | undefined, current: PlanSnapshot | null): string | null {
  if (startedAt && current) {
    let atStart: PlanSnapshot | null = null;
    for (const snapshot of history) {
      if (snapshot.at <= startedAt) atStart = snapshot;
      else break;
    }
    const then = atStart?.steps.find((step) => step.status === 'in_progress');
    // The same step now. Codex and OpenCode number steps by position, so a step
    // inserted above shifts every id after it: match the title first, then a
    // stable id with that title, then an id alone (Claude's, when the agent
    // renamed the step).
    const now = then && (
      current.steps.find((step) => step.id === then.id && step.title === then.title)
      ?? current.steps.find((step) => step.title === then.title)
      ?? current.steps.find((step) => step.id === then.id)
    );
    if (now) return now.id;
  }
  return current?.steps.find((step) => step.status === 'in_progress')?.id ?? null;
}
