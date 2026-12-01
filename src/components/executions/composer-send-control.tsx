'use client';
/**
 * The composer's send button and its menu (docs/message-queue.md,
 * docs/send-later.md). The menu answers one question, "when does this
 * message go?":
 *
 * - While the chat works, or waits out a usage limit, hovering the button
 *   shows Queue, Send now and Send later.
 * - While it's idle, right-click (or press and hold on a touch screen) shows
 *   Send and Send later. The tooltip names the right-click.
 *
 * Send later turns the menu into the time picker in place. Picking a time
 * sends the message then (`onSendLater`).
 */
import { useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ChevronRight, ListEnd, Loader2 } from 'lucide-react';
import { Button } from '@/components/system/button';
import { HoverCard, HoverCardTrigger, HoverPreviewContent } from '@/components/system/hover-preview';
import { MenuAction } from '@/components/system/menu-action';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/system/popover';
import { Kbd } from '@/components/ui/kbd';
import { Tip } from '@/components/ui/tip';
import { SendLaterPicker } from '@/components/chat-ui/queue/send-later-picker';
import { sendNowHint } from '@/components/chat-ui/queue/message-queue-strip';
import { whenAt } from '@/components/chat-ui/queue/send-later-time';
import type { SendLaterChoice } from '@/components/chat-ui/queue/send-later-repeat';
import { HOTKEYS } from '@/constants/commands';
import type { HarnessId } from '@/lib/harness/registry';

/** How long a touch holds the button before its menu opens instead of sending. */
const HOLD_MS = 450;

type Page = 'menu' | 'picker';

export function ComposerSendControl({
  state,
  canSend,
  sending,
  touch,
  hasPendingUploads,
  takesMessagesMidTurn,
  limit,
  waitUntil,
  onSend,
  onSendLater,
  history,
}: {
  /** Idle sends. Working queues behind the turn. Waiting queues for a usage limit's reset. */
  state: 'idle' | 'working' | 'waiting';
  canSend: boolean;
  sending: boolean;
  touch: boolean;
  hasPendingUploads: boolean;
  takesMessagesMidTurn: boolean;
  /** The usage limit the chat waits out, for the picker's "When Claude resets". */
  limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null;
  /** When a waiting chat's queued message goes. */
  waitUntil?: string | null;
  onSend: (mode: 'auto' | 'queue' | 'now') => void;
  /** Send later, once or on repeat. Without it the menu has no Send later, and an idle button has no menu. */
  onSendLater?: (choice: SendLaterChoice) => void;
  /** This chat's History in the picker, and how to show one of its messages. */
  history?: { sessionId: string; onShow: (eventId: string) => void };
}) {
  const [page, setPage] = useState<Page | null>(null);
  const [hovering, setHovering] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const queues = state !== 'idle';

  const openMenu = (next: Page = 'menu') => {
    if (!canSend || (!queues && !onSendLater)) return;
    setHovering(false);
    setPage(next);
  };
  const close = () => setPage(null);
  const cancelHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const queueRow = (
    <MenuAction
      density="compact"
      size={touch ? 'touch' : undefined}
      disabled={!canSend}
      onClick={() => { close(); onSend('queue'); }}
      label="Queue"
      description={state === 'waiting' && waitUntil ? `Sends ${whenAt(waitUntil)}, after the limit resets` : 'Sends when this turn finishes'}
      trailing={touch ? undefined : <Kbd>{HOTKEYS.queueMessage.label}</Kbd>}
    />
  );
  const sendNowRow = (
    <MenuAction
      density="compact"
      size={touch ? 'touch' : undefined}
      disabled={!canSend}
      onClick={() => { close(); onSend('now'); }}
      label="Send now"
      description={state === 'waiting' ? 'Tries it now. It may hit the limit again' : sendNowHint(true, !takesMessagesMidTurn)}
      trailing={touch ? undefined : <Kbd>{HOTKEYS.sendMessageNow.label}</Kbd>}
    />
  );
  const sendRow = (
    <MenuAction
      density="compact"
      size={touch ? 'touch' : undefined}
      disabled={!canSend}
      onClick={() => { close(); onSend('now'); }}
      label="Send"
      trailing={touch ? undefined : <Kbd>{HOTKEYS.sendMessage.label}</Kbd>}
    />
  );
  const laterRow = onSendLater && (
    <MenuAction
      density="compact"
      size={touch ? 'touch' : undefined}
      disabled={!canSend}
      onClick={() => { setHovering(false); setPage('picker'); }}
      label="Send later"
      description="Pick a time. It waits on your Home"
      trailing={<ChevronRight size={14} aria-hidden className="text-muted-foreground" />}
    />
  );

  const button: ReactNode = queues ? (
    <Button
      type="button"
      onClick={() => onSend('queue')}
      disabled={!canSend}
      aria-label="Queue message"
      variant="primary"
      icon
      size={touch ? 'touch' : 'sm'}
    >
      {sending ? <Loader2 size={13} className="animate-spin" /> : <ListEnd size={13} />}
    </Button>
  ) : (
    <Tip
      label={hasPendingUploads ? 'Waiting for upload to finish…' : touch || !onSendLater ? 'Send' : <span className="flex flex-col"><span>Send</span><span className="opacity-70">Right-click to send later</span></span>}
      shortcut={hasPendingUploads ? undefined : touch ? HOTKEYS.sendMessageAnywhere.label : HOTKEYS.sendMessage.label}
    >
      <Button
        type="button"
        onClick={() => onSend('auto')}
        disabled={!canSend}
        aria-label="Send message"
        variant="primary"
        icon
        size={touch ? 'touch' : 'sm'}
      >
        {sending ? <Loader2 size={13} className="animate-spin" /> : <ArrowUp size={13} />}
      </Button>
    </Tip>
  );

  return (
    <Popover open={page !== null} onOpenChange={(open) => { if (!open) close(); }}>
      <PopoverAnchor asChild>
        <span
          className="inline-flex"
          // Right-click, or a held touch, opens the menu instead of sending.
          onContextMenu={(event) => {
            if (touch || (!queues && !onSendLater)) return;
            event.preventDefault();
            openMenu();
          }}
          onPointerDown={(event) => {
            if (event.pointerType === 'mouse' || !canSend || (!queues && !onSendLater)) return;
            cancelHold();
            held.current = false;
            holdTimer.current = setTimeout(() => {
              held.current = true;
              navigator.vibrate?.(8);
              openMenu();
            }, HOLD_MS);
          }}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onClickCapture={(event) => {
            // The release that ends a hold doesn't also send.
            if (!held.current) return;
            held.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
        >
          {queues && !touch ? (
            // While the chat works or waits, hovering shows the ways to send and their keys.
            <HoverCard open={hovering && page === null} onOpenChange={setHovering} openDelay={150} closeDelay={150}>
              <HoverCardTrigger asChild>{button}</HoverCardTrigger>
              <HoverPreviewContent side="top" align="end" sideOffset={6} padding="xs" className="w-64">
                {queueRow}
                {sendNowRow}
                {laterRow}
              </HoverPreviewContent>
            </HoverCard>
          ) : button}
        </span>
      </PopoverAnchor>
      <PopoverContent side="top" align="end" sideOffset={6} padding="xs" className={page === 'picker' ? 'w-72' : 'w-64'}>
        {page === 'picker' ? (
          <SendLaterPicker
            limit={limit}
            touch={touch}
            autoFocus={!touch}
            onBack={() => setPage('menu')}
            onPick={(at) => {
              close();
              onSendLater?.({ kind: 'once', at });
            }}
            onRepeat={(repeat) => {
              close();
              onSendLater?.({ kind: 'repeat', repeat });
            }}
            history={history && { sessionId: history.sessionId, onShow: (eventId) => { close(); history.onShow(eventId); } }}
          />
        ) : (
          <>
            {queues ? <>{queueRow}{sendNowRow}</> : sendRow}
            {laterRow}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
