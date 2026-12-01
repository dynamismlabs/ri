'use client';
/**
 * Send later's History (docs/send-later.md): what already arrived in this
 * chat by time, newest first. A message sent later, one that waited out a
 * usage limit, and a schedule's message. Picking one shows it in the chat.
 * It lives in the picker, so it's there whether or not anything is up next.
 */
import type { ReactNode } from 'react';
import { ClockArrowUp, Gauge, Loader2, Repeat, type LucideIcon } from 'lucide-react';
import { MenuAction } from '@/components/system/menu-action';
import { useTimedHistory } from '@/hooks/use-message-queue';
import { apiErrorText } from '@/lib/api/client';
import type { TimedHistoryItem } from '@/lib/sessions/timed-history';
import { queuedMessagePreview } from './queue-preview';
import { whenPast } from './send-later-time';

const ICONS: Record<TimedHistoryItem['how'], LucideIcon> = { later: ClockArrowUp, limit: Gauge, schedule: Repeat };

/** How it came, under its text: "Sent later", "After the usage limit", "From Check on progress". */
export function timedHistoryHow(item: TimedHistoryItem): string {
  if (item.how === 'schedule') return item.scheduleName ? `From ${item.scheduleName}` : 'From a schedule';
  return item.how === 'limit' ? 'After the usage limit' : 'Sent later';
}

export function SendLaterHistory({ sessionId, onShow, touch }: {
  sessionId: string;
  onShow: (eventId: string) => void;
  touch: boolean;
}) {
  const { data, isPending, error } = useTimedHistory(sessionId);
  const note = (text: ReactNode) => <p role="status" className="flex items-center gap-1.5 px-2 pt-0.5 pb-1.5 text-[12px] text-muted-foreground">{text}</p>;
  if (isPending) return note(<><Loader2 size={12} className="animate-spin" aria-hidden />Loading</>);
  if (error) return note(`Couldn't load History. ${apiErrorText(error)}`);
  if (data.length === 0) return note('Nothing has been sent later or by a schedule in this chat yet.');
  return (
    <div className="flex max-h-72 flex-col overflow-y-auto" data-slot="send-later-history">
      {data.map((item) => {
        const Icon = ICONS[item.how];
        return (
          <MenuAction
            key={item.eventId}
            density="compact"
            size={touch ? 'touch' : undefined}
            onClick={() => onShow(item.eventId)}
            leading={<Icon size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
            label={<span className="block truncate">{queuedMessagePreview(item.content) || 'Message'}</span>}
            description={`${timedHistoryHow(item)} · ${whenPast(item.at)}`}
          />
        );
      })}
    </div>
  );
}
