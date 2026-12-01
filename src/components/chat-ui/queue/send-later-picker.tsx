'use client';
/**
 * Send later's time picker (docs/send-later.md): a few presets with their
 * exact times, and a box that reads a typed time. It lives inside whichever
 * popover opened it (the send button's menu, the + menu, a queued row's
 * time, the limit line), so it's a page, never a side submenu.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, Gauge, Hourglass, Sunrise, type LucideIcon } from 'lucide-react';
import { Field } from '@/components/system/field';
import { IconButton } from '@/components/system/icon-button';
import { MenuAction } from '@/components/system/menu-action';
import type { HarnessId } from '@/lib/harness/registry';
import { parseSendTime, presetTime, sendLaterPresets, whenSentence, type SendLaterPreset } from './send-later-time';

const PRESET_ICONS: Record<SendLaterPreset['key'], LucideIcon> = {
  reset: Gauge,
  hour: Hourglass,
  tomorrow: Sunrise,
  monday: CalendarDays,
};

const TYPE_HINT = 'Try 4pm, tomorrow 8am, mon 10am, in 2 hours';

export function SendLaterPicker({
  title = 'Send later',
  limit,
  onBack,
  onPick,
  autoFocus = true,
  touch = false,
}: {
  title?: string;
  /** The usage limit the chat waits out, for "When Claude resets". */
  limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null;
  /** Back to the menu this page opened from. */
  onBack?: () => void;
  onPick: (at: Date) => void;
  /** Focus the typed-time box on open. Off on a phone, where the keyboard would cover the presets. */
  autoFocus?: boolean;
  touch?: boolean;
}) {
  // Read once per open, so the presets' times don't shift under the pointer.
  const [now] = useState(() => new Date());
  const presets = useMemo(() => sendLaterPresets(now, limit), [now, limit]);
  const [typed, setTyped] = useState('');
  const parsed = useMemo(() => parseSendTime(typed), [typed]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  return (
    <div data-slot="send-later-picker" className="flex flex-col">
      <div className="flex items-center gap-1 px-1 pt-0.5 pb-1.5">
        {onBack && (
          <IconButton type="button" size="xs" variant="ghost" label="Back" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden />
          </IconButton>
        )}
        <span className={onBack ? 'text-[12.5px] font-semibold' : 'px-1.5 text-[12.5px] font-semibold'}>{title}</span>
      </div>
      {presets.map((preset) => {
        const Icon = PRESET_ICONS[preset.key];
        return (
          <MenuAction
            key={preset.key}
            density="compact"
            size={touch ? 'touch' : undefined}
            onClick={() => onPick(preset.at)}
            leading={<Icon size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
            label={preset.label}
            description={preset.description}
            trailing={<span className="shrink-0 pl-3 text-[12px] text-muted-foreground tabular-nums">{presetTime(preset.at, now)}</span>}
          />
        );
      })}
      <div className="mx-1 my-1.5 h-px bg-border" />
      <div className="px-1 pb-0.5">
        <Field
          ref={input}
          size={touch ? 'touch' : 'sm'}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (parsed) onPick(parsed);
          }}
          placeholder="Or type a time, like fri 2pm"
          aria-label="Type a time"
          autoComplete="off"
        />
        <p role="status" className="min-h-4 px-0.5 pt-1.5 text-[11.5px] text-muted-foreground">
          {!typed.trim() ? TYPE_HINT
            : parsed ? <>↩ to send <span className="font-semibold text-foreground">{whenSentence(parsed)}</span></>
            : 'Not a time yet. Try 4pm or tomorrow 8am'}
        </p>
      </div>
    </div>
  );
}
