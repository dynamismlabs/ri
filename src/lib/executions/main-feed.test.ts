import { describe, expect, it } from 'vitest';

import { launchRowsToShow, missingLaunchIds, placeBackgroundReports, ranInBackground } from './main-feed';
import { partitionSubagentEvents } from './subagent';

interface Row {
  id: string;
  source: string;
  raw: unknown;
  toolName: string | null;
  toolInput: unknown;
  externalToolCallId: string | null;
  externalParentToolCallId: string | null;
}

const base = (id: string, source: string, fields: Partial<Row> = {}): Row => ({
  id,
  source,
  raw: null,
  toolName: null,
  toolInput: null,
  externalToolCallId: null,
  externalParentToolCallId: null,
  ...fields,
});

/** A launch the agent waited for (`foreground`) or left running (`background`). */
const launch = (
  id: string,
  callId: string,
  opts: { tool?: string; background?: boolean; parent?: string | null } = {},
): Row =>
  base(id, 'tool_call', {
    toolName: opts.tool ?? 'Agent',
    toolInput: opts.background ? { prompt: 'p', run_in_background: true } : { prompt: 'p' },
    externalToolCallId: callId,
    externalParentToolCallId: opts.parent ?? null,
  });

/** A task's finished row as `parseStreamEvent` stores it. */
const finished = (id: string, taskType: string, toolUseId: string | null = null): Row =>
  base(id, 'background_task', {
    raw: {
      type: 'background_task',
      phase: 'completed',
      taskId: `task-${id}`,
      taskType,
      status: 'completed',
      toolUseId,
      report: { summary: 'done', outputFile: null, usage: null },
    },
  });

const step = (id: string, parent: string) => base(id, 'agent', { externalParentToolCallId: parent });
const say = (id: string) => base(id, 'agent');
const ids = (rows: readonly { id: string }[] | undefined) => (rows ?? []).map((r) => r.id);

describe('placeBackgroundReports', () => {
  it('drops a finished command: the row that started it says how it ended', () => {
    const rows = [launch('l', 'bash_1', { tool: 'Bash', background: true }), say('m'), finished('f', 'process', 'bash_1')];
    expect(ids(placeBackgroundReports(rows))).toEqual(['l', 'm']);
  });

  it('drops legacy Claude commands and tasks no harness named', () => {
    const rows = [say('m'), finished('a', 'local_bash'), finished('b', 'unknown'), base('c', 'background_task', { raw: null })];
    expect(ids(placeBackgroundReports(rows))).toEqual(['m']);
  });

  it('keeps the report of a subagent the agent left running: it is news', () => {
    const rows = [launch('l', 'agent_1', { background: true }), say('m'), finished('f', 'subagent', 'agent_1')];
    const out = placeBackgroundReports(rows);
    expect(ids(out)).toEqual(['l', 'm', 'f']);
    expect(out[2].externalParentToolCallId).toBeNull();
    expect(ids(partitionSubagentEvents(out).topLevel)).toEqual(['l', 'm', 'f']);
  });

  it('keeps a report whose launch it cannot see, and a Codex report with no launch id', () => {
    const rows = [say('m'), finished('far', 'local_agent', 'agent_old'), finished('codex', 'subagent')];
    expect(ids(placeBackgroundReports(rows))).toEqual(['m', 'far', 'codex']);
  });

  it('closes the transcript of a subagent the agent waited for', () => {
    const rows = [launch('l', 'agent_1'), step('s', 'agent_1'), finished('f', 'subagent', 'agent_1'), say('m')];
    const out = placeBackgroundReports(rows);
    const { topLevel, byParentCallId } = partitionSubagentEvents(out);
    expect(ids(topLevel)).toEqual(['l', 'm']);
    expect(ids(byParentCallId.get('agent_1'))).toEqual(['s', 'f']);
  });

  it('puts a subagent’s own subagent report inside that subagent', () => {
    const rows = [
      launch('outer', 'agent_1', { background: true }),
      launch('inner', 'agent_2', { background: true, parent: 'agent_1' }),
      finished('f', 'subagent', 'agent_2'),
      say('m'),
    ];
    const { topLevel, byParentCallId } = partitionSubagentEvents(placeBackgroundReports(rows));
    expect(ids(topLevel)).toEqual(['outer', 'm']);
    expect(ids(byParentCallId.get('agent_1'))).toEqual(['inner', 'f']);
  });

  it('leaves a report alone when its launch hangs off a call that is not a subagent', () => {
    const rows = [
      launch('skill', 'skill_1', { tool: 'Skill' }),
      launch('l', 'agent_1', { background: true, parent: 'skill_1' }),
      finished('f', 'subagent', 'agent_1'),
    ];
    const out = placeBackgroundReports(rows);
    expect(out[2].externalParentToolCallId).toBeNull();
  });

  it('returns the same list when there is nothing to place', () => {
    const rows = [say('a'), launch('l', 'agent_1')];
    expect(placeBackgroundReports(rows)).toBe(rows);
  });
});

describe('ranInBackground', () => {
  it('is true only for a launch marked to run in the background', () => {
    expect(ranInBackground(launch('a', 'x', { background: true }))).toBe(true);
    expect(ranInBackground(launch('b', 'y'))).toBe(false);
    expect(ranInBackground(base('c', 'tool_call', { toolInput: 'raw text' }))).toBe(false);
  });
});

describe('missingLaunchIds', () => {
  it('names the parents of steps and the launches of reports the page lacks', () => {
    const rows = [
      launch('here', 'agent_here'),
      step('s1', 'agent_here'),
      step('s2', 'agent_far'),
      finished('f', 'subagent', 'agent_report'),
      finished('cmd', 'process', 'bash_far'),
      base('self', 'tool_call', { toolName: 'Agent', externalToolCallId: 'loop', externalParentToolCallId: 'loop' }),
    ];
    expect(missingLaunchIds(rows)).toEqual(['agent_far', 'agent_report']);
  });

  it('looks from the newest event back and stops at the limit', () => {
    const rows = [step('a', 'p1'), step('b', 'p2'), step('c', 'p3')];
    expect(missingLaunchIds(rows, 2)).toEqual(['p2', 'p3']);
  });

  it('is empty when every launch is on the page', () => {
    expect(missingLaunchIds([launch('l', 'agent_1'), step('s', 'agent_1')])).toEqual([]);
  });
});

describe('launchRowsToShow', () => {
  it('keeps subagent launches and their results, not other calls or rows already loaded', () => {
    const fetched = [
      launch('agent', 'agent_1'),
      base('agent-result', 'tool_result', { externalToolCallId: 'agent_1' }),
      launch('bash', 'bash_1', { tool: 'Bash' }),
      base('bash-result', 'tool_result', { externalToolCallId: 'bash_1' }),
      launch('loaded', 'agent_2'),
    ];
    expect(ids(launchRowsToShow(fetched, new Set(['loaded'])))).toEqual(['agent', 'agent-result']);
  });
});
