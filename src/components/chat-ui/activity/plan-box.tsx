'use client';

import { Bot, Check, Circle, CircleSlash, Loader2, Terminal } from 'lucide-react';
import { useState } from 'react';

import { Card } from '@/components/system/card';
import { InlineAction } from '@/components/system/inline-action';
import type { BackgroundTask } from '@/hooks/use-background-tasks';
import { usePendingInput, useSession } from '@/hooks/use-execution';
import { useLiveBackgroundTasks } from '@/hooks/use-live-background-tasks';
import { usePlan } from '@/hooks/use-plan';
import type { PlanStep } from '@/lib/executions/plan';
import { cn } from '@/lib/utils';

import { BackgroundTasksSheet, elapsedSince, StopButton, taskName, useNow } from './background-tasks-sheet';
import { planBoxModel } from './plan-box-model';

/**
 * Where the work stands, at the end of the chat (docs/chat-sessions.md, "The
 * plan box"). The agent's plan, with each subagent under the step it works
 * for, then any it left running unclaimed, then commands it left running.
 * Two inks only: bright for what is happening now, muted for the rest, and
 * the working blue as the one color. A subagent opens beside the chat.
 */
export function PlanBox({ sessionId, isRunning }: { sessionId: string; isRunning: boolean }) {
  const plan = usePlan(sessionId);
  const work = useLiveBackgroundTasks(sessionId);
  const { data: session } = useSession(sessionId);
  const { data: pending } = usePendingInput(sessionId);
  const [open, setOpen] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const now = useNow(work.subagents.length > 0 || work.commands.length > 0);

  const model = planBoxModel({
    plan,
    subagents: work.subagents,
    commands: work.commands,
    isRunning,
    needsYou: session?.turnStatus ? session.turnStatus.needsYou : null,
    pendingInput: (pending?.length ?? 0) > 0,
  });

  const show = (id: string) => {
    setTaskId(id);
    setOpen(true);
  };

  return (
    <>
      {model && (
        <Card as="section" surface="pane" padding="sm" data-slot="plan-box" aria-label="Where the work stands" className="@container flex flex-col">
          {model.steps.length > 0 && (
            <ol className="flex flex-col">
              {model.steps.map(({ step, subagents }) => (
                <li key={step.id} className="flex flex-col">
                  <StepRow step={step} />
                  {subagents.length > 0 && (
                    <div className="flex flex-col pl-6">
                      {subagents.map((task) => <SubagentRow key={task.taskId} task={task} now={now} onOpen={show} />)}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {model.subagents.length > 0 && (
            <div className={cn('flex flex-col', model.steps.length > 0 && 'mt-1')}>
              {model.heading && (
                <div className="flex items-center gap-2.5 py-1 text-[12px] text-foreground">
                  <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-sky-500" />
                  <span>{model.heading}</span>
                </div>
              )}
              <div className="flex flex-col pl-6">
                {model.subagents.map((task) => <SubagentRow key={task.taskId} task={task} now={now} onOpen={show} />)}
              </div>
            </div>
          )}
          {(model.note || model.commands.length > 0) && (
            <div className={cn(
              'flex flex-col gap-1 text-[12px] text-muted-foreground',
              (model.steps.length > 0 || model.subagents.length > 0) && 'mt-2 border-t border-border pt-2',
            )}>
              {model.note && <p>{model.note}</p>}
              {model.commands.map((task) => (
                <div key={task.taskId} className="flex min-w-0 items-center gap-2">
                  <Terminal aria-hidden className="size-3 shrink-0" />
                  <InlineAction purpose="caption" onClick={() => show(task.taskId)} className="flex min-w-0 items-center text-left pointer-coarse:min-h-10!">
                    <span className="truncate">{taskName(task)}</span>
                  </InlineAction>
                  <span className="shrink-0">running</span>
                  <span className="ml-auto shrink-0">
                    <StopButton sessionId={sessionId} taskId={task.taskId} providerType={task.providerType} quiet />
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      <BackgroundTasksSheet
        open={open}
        onOpenChange={setOpen}
        sessionId={sessionId}
        events={work.events}
        tasks={work.tasks}
        taskId={taskId}
        onTaskChange={setTaskId}
      />
    </>
  );
}

function StepRow({ step }: { step: PlanStep }) {
  const now = step.status === 'in_progress';
  return (
    <div className={cn('flex items-start gap-2.5 py-1 text-[12px]', now ? 'text-foreground' : 'text-muted-foreground')}>
      <span aria-hidden className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
        {step.status === 'completed' ? <Check className="size-3.5" />
          : now ? <Loader2 className="size-3.5 animate-spin text-sky-500" />
            : step.status === 'cancelled' ? <CircleSlash className="size-3" />
              : <Circle className="size-3 opacity-60" />}
      </span>
      <span className={cn(step.status === 'cancelled' && 'line-through')}>
        <span className="sr-only">{STATUS_WORDS[step.status]}: </span>
        {step.title}
      </span>
    </div>
  );
}

const STATUS_WORDS: Record<PlanStep['status'], string> = {
  pending: 'To do',
  in_progress: 'Under way',
  completed: 'Done',
  cancelled: 'Dropped',
};

/**
 * A running subagent: its name, what it's doing now, how long it has run.
 * Opens beside the chat. A narrow box gives the name the room, since what
 * it's doing would be cut to a letter, and touch gets a full-height row.
 */
function SubagentRow({ task, now, onOpen }: { task: BackgroundTask; now: number; onOpen: (taskId: string) => void }) {
  const elapsed = elapsedSince(task.startedAt, now);
  return (
    <InlineAction purpose="caption" onClick={() => onOpen(task.taskId)} className="flex w-full min-w-0 items-center gap-2 text-left pointer-coarse:min-h-10!">
      <Bot aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate text-foreground @md:max-w-[70%] @md:shrink-0">{taskName(task)}</span>
      {task.activity && <span className="hidden min-w-0 truncate text-muted-foreground @md:block">{task.activity}</span>}
      {elapsed && <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{elapsed}</span>}
    </InlineAction>
  );
}
