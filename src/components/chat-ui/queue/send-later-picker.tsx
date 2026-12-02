'use client';
/**
 * Send later's time picker (docs/send-later.md). It starts simple: three
 * times and a box that reads a typed time. Where a repeat makes sense, one
 * more row opens Repeat: presets, then Custom (how often, which hours, which
 * days), then the Schedules window for anything beyond. The box takes "every
 * 2 hours" too, so a quick repeat needs no extra step. Last, History: what
 * already arrived in this chat by time.
 *
 * It lives inside whichever popover opened it (the send button's menu, the +
 * menu, a row's time in Up next, the limit line), so each step is a page,
 * never a side submenu.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Gauge, History, Hourglass, Repeat, Sunrise, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Field } from '@/components/system/field';
import { IconButton } from '@/components/system/icon-button';
import { InlineAction } from '@/components/system/inline-action';
import { MenuAction } from '@/components/system/menu-action';
import { NativeSelect } from '@/components/system/native-select';
import { openSchedulesWindow } from '@/lib/client/schedules-window';
import type { HarnessId } from '@/lib/harness/registry';
import { parseSendTime, presetTime, sendLaterPresets, whenSentence, type SendLaterPreset } from './send-later-time';
import { SendLaterHistory } from './send-later-history';
import {
  DEFAULT_CUSTOM_REPEAT,
  REPEAT_PRESETS,
  customRepeatChoice,
  describeRepeat,
  looksLikeRepeat,
  parseRepeat,
  repeatHint,
  type CustomRepeat,
  type RepeatChoice,
} from './send-later-repeat';

const PRESET_ICONS: Record<SendLaterPreset['key'], LucideIcon> = {
  reset: Gauge,
  hour: Hourglass,
  tomorrow: Sunrise,
  monday: CalendarDays,
};

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOURS = Array.from({ length: 25 }, (_, hour) => hour);

function hourLabel(hour: number): string {
  if (hour === 0 || hour === 24) return '12 AM';
  if (hour === 12) return '12 PM';
  return `${hour % 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

type Page = 'once' | 'repeat' | 'history';

export function SendLaterPicker({
  title,
  limit,
  onBack,
  onPick,
  onRepeat,
  startOn = 'once',
  history,
  holdTip = false,
  autoFocus = true,
  touch = false,
}: {
  title?: string;
  /** The usage limit the chat waits out, for "When Claude resets". */
  limit?: { harness: HarnessId; resumeAt: string | null; limit: string | null } | null;
  /** Back to the menu this picker opened from. */
  onBack?: () => void;
  /** A time, once. Without it the picker only offers repeats. */
  onPick?: (at: Date) => void;
  /** A repeat. Without it the picker only offers one time. */
  onRepeat?: (repeat: RepeatChoice) => void;
  /** Open on Repeat, to change how often an existing repeat goes. */
  startOn?: 'once' | 'repeat';
  /** This chat's History, and how to show one of its messages. Without it, no History row. */
  history?: { sessionId: string; onShow: (eventId: string) => void };
  /**
   * Teach the phone's shortcut where it's wanted: opened from the + menu on
   * a touch screen, Send later says the send button can be held to get here.
   */
  holdTip?: boolean;
  /** Focus the typed-time box on open. Off on a phone, where the keyboard would cover the presets. */
  autoFocus?: boolean;
  touch?: boolean;
}) {
  // Read once per open, so the presets' times don't shift under the pointer.
  const [now] = useState(() => new Date());
  const [page, setPage] = useState<Page>(onPick ? startOn : 'repeat');
  const presets = useMemo(() => sendLaterPresets(now, limit), [now, limit]);
  const [typed, setTyped] = useState('');
  const typedRepeat = useMemo(() => (onRepeat && looksLikeRepeat(typed) ? parseRepeat(typed) : null), [onRepeat, typed]);
  const typedOnce = useMemo(() => (onPick && !looksLikeRepeat(typed) ? parseSendTime(typed) : null), [onPick, typed]);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState<CustomRepeat>(DEFAULT_CUSTOM_REPEAT);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus || page !== 'once') return;
    const frame = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, page]);

  const fieldSize = touch ? 'touch' : 'md';
  const header = (label: string, back?: () => void) => (
    <div className="flex items-center gap-1 px-1 pt-0.5 pb-1.5">
      {back && (
        <IconButton type="button" size="xs" variant="ghost" label="Back" onClick={back}>
          <ChevronLeft size={14} aria-hidden />
        </IconButton>
      )}
      <span className={back ? 'text-[12.5px] font-semibold' : 'px-1.5 text-[12.5px] font-semibold'}>{label}</span>
    </div>
  );
  const trailing = (text: string) => <span className="shrink-0 pl-3 text-[12px] text-muted-foreground tabular-nums">{text}</span>;

  if (page === 'history' && history) {
    return (
      <div data-slot="send-later-picker" className="flex flex-col">
        {header('History', () => setPage('once'))}
        <SendLaterHistory sessionId={history.sessionId} onShow={history.onShow} touch={touch} />
      </div>
    );
  }

  if (page === 'repeat') {
    const customChoice = customRepeatChoice(custom);
    return (
      <div data-slot="send-later-picker" className="flex flex-col">
        {header(title ?? 'Repeat', onPick ? () => setPage('once') : onBack)}
        {REPEAT_PRESETS.map((preset) => (
          <MenuAction
            key={preset.key}
            density="compact"
            size={touch ? 'touch' : undefined}
            onClick={() => onRepeat?.(preset.repeat)}
            leading={<Repeat size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
            label={preset.label}
            trailing={trailing(repeatHint(preset.repeat, now))}
          />
        ))}
        <MenuAction
          density="compact"
          size={touch ? 'touch' : undefined}
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((open) => !open)}
          leading={<Repeat size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
          label="Custom"
          trailing={<ChevronRight size={14} aria-hidden className={customOpen ? 'rotate-90 text-muted-foreground' : 'text-muted-foreground'} />}
        />
        {customOpen && (
          <div className="grid gap-2 px-2 pt-1 pb-1">
            <div className="flex items-end gap-2">
              <Field
                type="number"
                min={1}
                step={1}
                label="Every"
                size={fieldSize}
                value={custom.every}
                onChange={(event) => setCustom((value) => ({ ...value, every: Math.max(1, Number(event.target.value) || 1) }))}
                className="w-20"
                controlClassName="block w-full"
              />
              <NativeSelect
                size={fieldSize}
                aria-label="Unit"
                value={custom.unit}
                onChange={(event) => setCustom((value) => ({ ...value, unit: event.target.value as CustomRepeat['unit'] }))}
                className="w-auto"
              >
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
              </NativeSelect>
            </div>
            <div className="flex items-end gap-2">
              <NativeSelect
                size={fieldSize}
                label="From"
                value={custom.from}
                onChange={(event) => setCustom((value) => ({ ...value, from: Number(event.target.value) }))}
                className="w-auto"
              >
                {HOURS.slice(0, 24).map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
              </NativeSelect>
              <NativeSelect
                size={fieldSize}
                label="Until"
                value={custom.to}
                onChange={(event) => setCustom((value) => ({ ...value, to: Number(event.target.value) }))}
                className="w-auto"
              >
                {HOURS.slice(1).map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
              </NativeSelect>
            </div>
            <div role="group" aria-label="Days" className="flex gap-1">
              {DAY_LETTERS.map((letter, day) => {
                const on = custom.days.includes(day);
                return (
                  <Button
                    key={day}
                    type="button"
                    variant={on ? 'primary' : 'secondary'}
                    size="xs"
                    icon
                    aria-pressed={on}
                    aria-label={DAY_NAMES[day]}
                    onClick={() => setCustom((value) => ({ ...value, days: on ? value.days.filter((d) => d !== day) : [...value.days, day] }))}
                  >
                    {letter}
                  </Button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="min-w-0 text-[11.5px] text-muted-foreground">{describeRepeat(customChoice)}</span>
              <Button type="button" variant="primary" size="xs" disabled={custom.days.length === 0 || custom.from >= custom.to} onClick={() => onRepeat?.(customChoice)}>
                Repeat
              </Button>
            </div>
          </div>
        )}
        <div className="mx-1 my-1.5 h-px bg-border" />
        <div className="px-2 pb-1">
          <InlineAction type="button" appearance="link" purpose="caption" onClick={() => openSchedulesWindow()}>
            More options in Schedules
          </InlineAction>
        </div>
      </div>
    );
  }

  return (
    <div data-slot="send-later-picker" className="flex flex-col">
      {header(title ?? 'Send later', onBack)}
      {holdTip && <p className="px-2.5 pb-1.5 text-[11.5px] text-muted-foreground">Next time, hold the send button.</p>}
      {presets.map((preset) => {
        const Icon = PRESET_ICONS[preset.key];
        return (
          <MenuAction
            key={preset.key}
            density="compact"
            size={touch ? 'touch' : undefined}
            onClick={() => onPick?.(preset.at)}
            leading={<Icon size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
            label={preset.label}
            description={preset.description}
            trailing={trailing(presetTime(preset.at, now))}
          />
        );
      })}
      <div className="px-1 pt-1 pb-0.5">
        <Field
          ref={input}
          size={fieldSize}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (typedRepeat) onRepeat?.(typedRepeat);
            else if (typedOnce) onPick?.(typedOnce);
          }}
          placeholder="Or type a time, like fri 2pm"
          aria-label="Type a time"
          autoComplete="off"
        />
        <p role="status" className="min-h-4 px-0.5 pt-1.5 text-[11.5px] text-muted-foreground">
          {!typed.trim() ? (onRepeat ? 'Try 4pm, tomorrow 8am or every 2 hours' : 'Try 4pm, tomorrow 8am, mon 10am, in 2 hours')
            : typedRepeat ? <>↩ to repeat <span className="font-semibold text-foreground">{describeRepeat(typedRepeat).toLowerCase()}</span></>
            : typedOnce ? <>↩ to send <span className="font-semibold text-foreground">{whenSentence(typedOnce)}</span></>
            : 'Not a time yet. Try 4pm or tomorrow 8am'}
        </p>
      </div>
      {(onRepeat || history) && <div className="mx-1 my-1 h-px bg-border" />}
      {onRepeat && (
        <MenuAction
          density="compact"
          size={touch ? 'touch' : undefined}
          onClick={() => setPage('repeat')}
          leading={<Repeat size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
          label="Repeat"
          trailing={<ChevronRight size={14} aria-hidden className="text-muted-foreground" />}
        />
      )}
      {history && (
        <MenuAction
          density="compact"
          size={touch ? 'touch' : undefined}
          onClick={() => setPage('history')}
          leading={<History size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
          label="History"
          trailing={<ChevronRight size={14} aria-hidden className="text-muted-foreground" />}
        />
      )}
    </div>
  );
}
