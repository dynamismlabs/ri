'use client';

import type { ReactNode } from 'react';
import { CheckCircle2, Circle, ArrowRight } from 'lucide-react';
import { Button } from '@/components/system/button';
import { cn } from '@/lib/utils';
import { setSettingsSection } from '@/components/settings/settings-store';
import type { ChecklistItem, SetupChecklist } from '@/components/settings/use-setup-checklist';
import { APP_NAME } from '@/constants/app';

/**
 * The "Get started" checklist. Each item is derived-done, actionable (jump to
 * its tab), or dismissed
 * (button → inline "do it later" guidance, with undo).
 * The whole tab auto-hides once every item is done-or-dismissed (handled by the
 * modal), so this pane only renders while there's still something to nudge.
 */
export function GetStartedSection({ checklist }: { checklist: SetupChecklist }) {
  const { items, doneCount, total, dismiss, restore } = checklist;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-[12.5px] leading-relaxed text-foreground/90">
          A few quick steps to get the most out of {APP_NAME}. Do what&apos;s useful, skip what isn&apos;t. This
          disappears once you&apos;re set.
        </p>
        <div className="flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {doneCount}/{total} done
          </span>
        </div>
      </div>

      <ul className="space-y-2">
        {items.map((item) => (
          <JumpItem key={item.id} item={item} dismiss={() => dismiss(item.id)} restore={() => restore(item.id)} />
        ))}
      </ul>
    </div>
  );
}

interface ItemProps {
  item: ChecklistItem;
  dismiss: () => void;
  restore: () => void;
}

function Row({ item, note, children }: { item: ChecklistItem; note?: ReactNode; children?: ReactNode }) {
  return (
    <li
      className={cn(
        'flex items-center gap-3 rounded-lg border p-3',
        item.done ? 'border-border/60 bg-card/30' : 'border-border bg-background',
      )}
    >
      {item.done ? (
        <CheckCircle2 size={16} className="shrink-0 text-emerald-500" />
      ) : (
        <Circle size={16} className={cn('shrink-0', item.dismissed ? 'text-muted-foreground/40' : 'text-muted-foreground')} />
      )}

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'text-sm font-medium',
            item.done ? 'text-muted-foreground line-through' : item.dismissed ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {item.label}
        </p>
        {note && <p className="mt-0.5 text-[11px] text-muted-foreground/80">{note}</p>}
      </div>

      {children}
    </li>
  );
}

function SetUpButton({ item }: { item: ChecklistItem }) {
  return (
    <Button variant="primary" size="sm" onClick={() => setSettingsSection(item.section)}>
      Set up
      <ArrowRight aria-hidden />
    </Button>
  );
}

/** Most items: Set up jumps to the item's tab, and Skip turns the buttons into a hint with Undo. */
function JumpItem({ item, dismiss, restore }: ItemProps) {
  return (
    <Row item={item} note={item.dismissed && !item.done ? item.hint : null}>
      {item.done ? null : item.dismissed ? (
        <Button variant="ghost" size="sm" onClick={restore}>
          Undo
        </Button>
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          <SetUpButton item={item} />
          <Button variant="ghost" size="sm" onClick={dismiss}>
            Skip
          </Button>
        </div>
      )}
    </Row>
  );
}
