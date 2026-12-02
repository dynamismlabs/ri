'use client';

import { createContext, useContext } from 'react';

import type { BackgroundTask } from '@/hooks/use-background-tasks';

const EMPTY: ReadonlyMap<string, BackgroundTask> = new Map();

/**
 * Background tasks by the tool call that started them. A command the agent
 * left running finishes on its own launch row rather than as a row of its
 * own, so the row reads this to say how it ended.
 */
export const BackgroundTasksByCallContext = createContext<ReadonlyMap<string, BackgroundTask>>(EMPTY);

export function useBackgroundTaskForCall(callId: string | null | undefined): BackgroundTask | undefined {
  const tasks = useContext(BackgroundTasksByCallContext);
  return callId ? tasks.get(callId) : undefined;
}

/** Index tasks by their launching call. Later entries win, like the reducer. */
export function tasksByCall(tasks: readonly BackgroundTask[]): ReadonlyMap<string, BackgroundTask> {
  if (tasks.length === 0) return EMPTY;
  const map = new Map<string, BackgroundTask>();
  for (const task of tasks) if (task.toolUseId) map.set(task.toolUseId, task);
  return map;
}
