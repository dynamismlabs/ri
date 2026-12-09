'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Card } from '@/components/system/card';
import type { useContinueSession } from '@/hooks/use-execution';
import { apiErrorText } from '@/lib/api/client';
import { cn } from '@/lib/utils';

/**
 * Above the composer of a chat that's archived: the way to reopen it, and why
 * it couldn't when that failed. Opening a chat in full reopens it by itself, so
 * there it only shows after a failure (a drive that isn't connected, say).
 */
export function ArchivedChatNotice({ reopen }: { reopen: ReturnType<typeof useContinueSession> }) {
  // What went wrong stays up while it tries again, rather than blinking away and back.
  const [failure, setFailure] = useState<unknown>(null);
  if (reopen.error && reopen.error !== failure) setFailure(reopen.error);
  return (
    // The composer's column, as the review bar has it.
    <div className="mx-auto max-w-3xl px-3 py-2 sm:px-5">
      <Card padding="md" density="row" className="flex flex-wrap items-center justify-between gap-3">
        {/* The reason gets a line's width before the button goes below it. */}
        <div className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', !!failure && 'basis-60')} role={failure ? 'alert' : undefined}>
          {failure ? (
            <>
              <p className="font-medium text-foreground">This chat couldn&apos;t be reopened.</p>
              <p className="text-muted-foreground">{apiErrorText(failure)}</p>
            </>
          ) : (
            <p>This chat is archived.</p>
          )}
        </div>
        <Button
          type="button"
          disabled={reopen.isPending}
          onClick={() => reopen.mutate(undefined)}
          variant="primary"
          size="md"
          className="inline-flex flex-shrink-0 items-center gap-1.5"
        >
          {reopen.isPending && <Loader2 size={11} className="animate-spin" />}
          {failure ? 'Try again' : 'Continue'}
        </Button>
      </Card>
    </div>
  );
}
