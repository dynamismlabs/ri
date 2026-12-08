'use client';

import { useId } from 'react';
import { Card } from '@/components/system/card';
import { Switch } from '@/components/ui/switch';
import { useOptionalHomeContext } from '@/components/home/home-context';
import { useHudWork } from '@/lib/client/calendar-work';

/**
 * The top bar's "hours of human work today" pill (docs/work-view.md,
 * "Header"), on its own switch: the calendar's Agent work switch only
 * changes the calendar. Remembered per browser, like that one. A team's top
 * bar has no pill, so a team has no switch either.
 */
export function TopBarWorkSetting() {
  const id = useId();
  const { on, setOn } = useHudWork();
  const team = useOptionalHomeContext()?.home.kind === 'team';
  if (team) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-medium text-foreground">Top bar</h3>
      <Card padding="md">
        <div className="flex items-center justify-between gap-4">
          <div>
            <label htmlFor={id} className="text-sm text-foreground">Human work today</label>
            <p id={`${id}-description`} className="mt-0.5 text-[11px] text-muted-foreground/85">
              How many hours of human work you and your agents have done today. Click it to open today in the calendar. The calendar&apos;s Agent work switch doesn&apos;t change it.
            </p>
          </div>
          <Switch id={id} size="sm" checked={on} aria-describedby={`${id}-description`} onCheckedChange={setOn} />
        </div>
      </Card>
    </section>
  );
}
