'use client';

import { ChevronRight } from 'lucide-react';
import { IconButton } from '@/components/system/icon-button';
import { MenuAction } from '@/components/system/menu-action';
import { CoordinatorAvatar } from '@/components/shared/coordinator-mark';
import { AgentIcon } from '@/components/agents/agent-icon';
import { Tip } from '@/components/ui/tip';
import { useCoordinatorName } from '@/hooks/use-user-state';
import { startedByTitle, type StartedBy } from '@/lib/sessions/started-by';
import { cn } from '@/lib/utils';
import { useOpenStartedParent } from './started-mark';

/** Folding is its own small target, beside the action that opens the parent. */
export function StartedDisclosure({ title, open, onToggle, touch = false }: {
  title: string;
  open: boolean;
  onToggle: () => void;
  touch?: boolean;
}) {
  return <IconButton
    type="button"
    label={`${open ? 'Collapse' : 'Expand'} chats started by ${title}`}
    aria-expanded={open}
    onClick={onToggle}
    data-started-fold
    size={touch ? 'touch' : 'sm'}
    className={cn('shrink-0', touch ? 'min-h-11 min-w-11' : 'min-h-8 min-w-8')}
  >
    <ChevronRight size={touch ? 16 : 12} aria-hidden className={cn('text-muted-foreground transition-transform', open && 'rotate-90')} />
  </IconButton>;
}

/** The parent stays named and navigable whether its children are folded or open. */
export function StartedGroupHeading({ startedBy, count, open, onToggle, onPick, touch = false }: {
  startedBy: StartedBy;
  count: number;
  open: boolean;
  onToggle: () => void;
  onPick?: () => void;
  touch?: boolean;
}) {
  const title = startedByTitle(startedBy, useCoordinatorName());
  const openParent = useOpenStartedParent(startedBy);
  return <div className="flex min-w-0 items-center">
    <MenuAction
      type="button"
      density={touch ? 'normal' : 'compact'}
      size={touch ? 'touch' : undefined}
      aria-label={`Open ${title}`}
      data-started-parent={startedBy.address}
      onClick={() => { onPick?.(); openParent(); }}
      className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
    >
      {startedBy.kind === 'home' ? <CoordinatorAvatar size="sm" /> : <AgentIcon workspace={{
        name: startedBy.workspaceName ?? 'Agent', attachments: startedBy.workspaceAttachments,
        emoji: startedBy.workspaceEmoji, areaId: startedBy.workspaceAreaId,
      }} size="sm" />}
      <span className="min-w-0 flex-1 leading-tight">
        <Tip label={title} onlyWhenTextHidden>
          <span className={cn('block truncate font-medium text-foreground/90', touch ? 'text-sm' : 'text-[11.5px]')}>{title}</span>
        </Tip>
        <span className={cn('mt-0.5 block text-muted-foreground/70', touch ? 'text-xs' : 'text-[10px]')}>{count} started chats</span>
      </span>
    </MenuAction>
    <StartedDisclosure title={title} open={open} onToggle={onToggle} touch={touch} />
  </div>;
}
