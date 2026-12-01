'use client';

import { useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { useUserState, useUpdateUserState } from '@/hooks/use-user-state';

/**
 * Whether a chat stopped by a usage limit continues on its own once the limit
 * resets (docs/send-later.md), on by default. A chat's own limit line can turn
 * it off for that chat.
 */
export function LimitAutoContinueSetting() {
  const id = useId();
  const preference = useUserState();
  const update = useUpdateUserState();
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-[12px] font-medium text-foreground">Continue chats after usage limits</label>
        <p id={`${id}-description`} className="mt-0.5 text-[11px] text-muted-foreground">
          When a limit stops a chat, it carries on a minute after the limit resets. You can turn this off for one chat from its limit message.
        </p>
      </div>
      <Switch
        id={id}
        size="sm"
        checked={preference.data?.limitAutoContinue ?? true}
        disabled={!preference.isSuccess}
        aria-describedby={`${id}-description`}
        onCheckedChange={(limitAutoContinue) => update.mutate({ limitAutoContinue })}
      />
    </div>
  );
}
