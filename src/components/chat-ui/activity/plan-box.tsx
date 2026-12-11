'use client';

import { Bot, Check, Circle, CircleDot, CircleSlash, Loader2, Terminal, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Card } from '@/components/system/card';
import { InlineAction } from '@/components/system/inline-action';
import type { BackgroundTask } from '@/hooks/use-background-tasks';
import { usePendingInput, useSession } from '@/hooks/use-execution';
import { useLiveBackgroundTasks } from '@/hooks/use-live-background-tasks';
import { usePlan } from '@/hooks/use-plan';
import { planProgress, type PlanStep } from '@/lib/executions/plan';
import { cn } from '@/lib/utils';

import { BackgroundTasksSheet, elapsedSince, StopButton, taskName, useNow } from './background-tasks-sheet';
import { planBoxModel } from './plan-box-model';

/**
 * Where the work stands, at the end of the chat (docs/chat-sessions.md, "The
 * plan box"). First whether you need to do anything, then up to three named
 * sections, always in this order: the agent's plan, the subagents it started,
 * and the commands it left running. Two inks, and one color: blue is running
 * now, so a box with no blue has nothing running. A task opens beside the chat.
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
        <Card as="section" surface="pane" padding="sm" data-slot="plan-box" aria-label="Where the work stands" className="@container flex flex-col gap-2.5">
          {model.answer && <p className="text-[12px] text-foreground">{model.answer}</p>}
          {model.steps.length > 0 && (
            <BoxSection label="Plan" detail={planProgress(model.steps)}>
              <ol className="flex flex-col">
                {model.steps.map((step) => <StepRow key={step.id} step={step} working={model.working} />)}
              </ol>
            </BoxSection>
          )}
          {model.subagents.length > 0 && (
            <BoxSection label="Subagents">
              {model.subagents.map((task) => <TaskRow key={task.taskId} icon={Bot} task={task} now={now} onOpen={show} />)}
            </BoxSection>
          )}
          {model.commands.length > 0 && (
            <BoxSection label="Background commands">
              {model.commands.map((task) => (
                <TaskRow key={task.taskId} icon={Terminal} task={task} now={now} onOpen={show}>
                  <StopButton sessionId={sessionId} taskId={task.taskId} providerType={task.providerType} quiet />
                </TaskRow>
              ))}
            </BoxSection>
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

/** One kind of work under its name. */
function BoxSection({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col">
      <div className="flex items-baseline justify-between gap-3 text-[11px] text-muted-foreground">
        <h3>{label}</h3>
        {detail && <span className="shrink-0 tabular-nums">{detail}</span>}
      </div>
      {children}
    </section>
  );
}

function StepRow({ step, working }: { step: PlanStep; working: boolean }) {
  const current = step.status === 'in_progress';
  return (
    <li className={cn('flex items-start gap-2.5 py-1 text-[12px]', current ? 'text-foreground' : 'text-muted-foreground')}>
      <span aria-hidden className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
        {step.status === 'completed' ? <Check className="size-3.5" />
          : current && working ? <Loader2 className="size-3.5 animate-spin text-sky-500" />
            : current ? <CircleDot className="size-3.5" />
              : step.status === 'cancelled' ? <CircleSlash className="size-3" />
                : <Circle className="size-3 opacity-60" />}
      </span>
      <span className={cn(step.status === 'cancelled' && 'line-through')}>
        <span className="sr-only">{current && !working ? 'Up to here' : STATUS_WORDS[step.status]}: </span>
        {step.title}
      </span>
    </li>
  );
}

const STATUS_WORDS: Record<PlanStep['status'], string> = {
  pending: 'To do',
  in_progress: 'Under way',
  completed: 'Done',
  cancelled: 'Dropped',
};

/**
 * A running subagent or command: its name, what it's doing now, how long it
 * has run. Opens beside the chat. A narrow box gives the name the room, since
 * what it's doing would be cut to a letter, and touch gets a full-height row.
 */
function TaskRow({ icon: Icon, task, now, onOpen, children }: {
  icon: LucideIcon;
  task: BackgroundTask;
  now: number;
  onOpen: (taskId: string) => void;
  /** A control at the end of the row. */
  children?: ReactNode;
}) {
  const elapsed = elapsedSince(task.startedAt, now);
  return (
    <div className="flex min-w-0 items-center gap-2 py-1 pointer-coarse:py-0">
      <InlineAction purpose="caption" onClick={() => onOpen(task.taskId)} className="flex min-w-0 flex-1 items-center text-left pointer-coarse:min-h-10!">
        {/* With the control's own gap, names line up with the plan's steps. */}
        <Icon aria-hidden className="mr-1.5 size-3.5 shrink-0 text-sky-500" />
        <span className="min-w-0 truncate text-foreground @md:max-w-[70%] @md:shrink-0">{taskName(task)}</span>
        {task.activity && <span className="ml-1 hidden min-w-0 truncate text-muted-foreground @md:block">{task.activity}</span>}
        {elapsed && <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{elapsed}</span>}
      </InlineAction>
      {children && <span className="shrink-0">{children}</span>}
    </div>
  );
}
