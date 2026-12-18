import type { HarnessId } from '@/lib/harness/registry';

/**
 * How each harness keeps a plan, or null for one Ri gets no plan from.
 *
 * Claude Code hands its to-do tools over only when asked (it defers them
 * behind ToolSearch), so turning them on isn't enough: in trials on 2.1.341
 * Claude planned in none of three runs with the tools on, and in the one run
 * told to load them. `ENABLE_TOOL_SEARCH=false` would also do it, by putting
 * every connector's tools in every chat.
 */
const PLAN_TOOLS: Record<HarnessId, string | null> = {
  claude: 'Your plan tools are `TaskCreate` and `TaskUpdate`. If they aren\'t loaded, load both first with ToolSearch (`select:TaskCreate,TaskUpdate`). They hold your own checklist, separate from the person\'s tasks in Ri.',
  codex: 'Your plan tool is `update_plan`.',
  opencode: 'Your plan tool is `todowrite`.',
  cursor: null,
  antigravity: null,
};

/** What a chat's agent is told about keeping a plan, shown in Progress. */
export function planInstructions(harness: HarnessId): string {
  const tools = PLAN_TOOLS[harness];
  if (!tools) return '';
  return '**Keep a plan the person can follow.** When a request takes three or more steps, list them before you start, ' +
    'mark each one as you start and finish it, and leave none unfinished that you did. ' +
    `The steps appear in Progress above the message box. Skip it for questions and quick changes. ${tools}`;
}
