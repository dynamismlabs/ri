# Send later

Status: proposed (2026-11-27). Not built. Extends the message queue
(`docs/message-queue.md`). Clickable mockup: `personal/send-later-mockup/index.html`
on the AI Mac Mini, hosted at https://ri-send-later-trey.beamd.run while its
server runs. Its eight numbered steps are moments of this one design, not
alternatives.

## Summary

A person can write a message now and have their Home send it to the chat at
a time they pick. A scheduled message is a queued message with a time: it
waits in the same strip above the message box, has the same Send now, Edit
and Delete, is kept in the same table on the Home, and goes out through the
same send path, as the person's own message.

Three ways in, no new permanent button:

1. **The send button's menu.** While the chat works, hovering send already
   shows Queue and Send now. Send later is a third row. While the chat is
   idle, right-click (or press and hold on a phone) opens the same menu with
   Send and Send later.
2. **A Send later row in the + menu,** for people who never right-click.
3. **The usage-limit line,** which offers "Continue at 3:40 PM" when a turn
   stops on a provider limit. See [Relationship to PR #77](#relationship-to-pr-77).

## Why

In Slack or Messages, scheduled send exists so a person isn't messaged at a
bad hour. An agent doesn't care when it's messaged, so that reason mostly
doesn't apply here. Three that do:

- **Usage limits.** The engine is out of usage until a known reset time. The
  person wants the chat to carry on then, without staying up for it.
- **Timing against the world.** "After CI finishes, merge it", "at 9 tomorrow,
  check the overnight export", "Monday morning, write the weekly update".
- **Not starting now.** Telling a chat "do X at 9" in words spends a turn
  now (usage the person may not have), and the agent sees the instruction
  hours early.

Evidence from the owner's Home on 2026-11-27: of the 100 one-time schedules
there, 84 send a message into an existing chat. Most are agents waking
themselves (a different need, which stays on schedules). The person-driven
ones are usage limits: the night of 2026-11-26 the owner had a chat set up
three "resume after Claude's limit resets" schedules for 11:41 PM. Each of
those arrived as `[from trigger …]` rather than as the owner's message, and
setting them up took a turn.

## What the person sees

### 1. The send button's menu

The send arrow looks the same as today. Its menu answers one question,
"when does this message go?"

| Chat | How it opens | Rows |
| --- | --- | --- |
| Working | Hover (existing `HoverCard`), or right-click / hold | Queue ↩ · Send now ⌘↩ · **Send later ›** |
| Idle, with text | Right-click, or press and hold on a touch screen | Send ↩ · **Send later ›** |
| Empty box, or Stop showing | Nothing new | |

- The idle send button's tooltip gains a second line, "Right-click to send
  later", so a person who hovers learns the gesture without new chrome. It
  uses `Tip` as today. Touch screens show no tooltip, and the hold is the
  phone's ordinary long-press.
- Hold is 450 ms of pointer-down on a touch pointer, with a light haptic
  where `navigator.vibrate` exists. The release that ends a hold doesn't
  also send. The button sets `-webkit-touch-callout: none` and
  `user-select: none` so iOS doesn't offer text selection.
- Send later's row says "Pick a time. It waits on your Home".
- No keyboard shortcut in v1. See [Open questions](#open-questions).

### 2. The time picker

Choosing Send later turns the same popover into the picker in place, with a
back arrow. It isn't a side submenu, because Radix's side submenus open only
sideways and run off a phone screen (why the + menu has none).

Presets, each showing its exact time on the right:

| Preset | Shown when | Time |
| --- | --- | --- |
| When Claude resets (the chat's engine name) | The Usage pill is red for the chat's engine (90% or more of a window, or blocked), or a turn just stopped on its limit | The reset Ri reads for the Usage pill, or #77's computed resume time (reset plus one minute). Subtitle "Your 5-hour limit is at 92%" or "…is used up" |
| In 1 hour | Always | now + 60 min |
| Tomorrow morning | Always | 9:00 AM tomorrow |
| Monday morning | When Monday isn't tomorrow | 9:00 AM next Monday |

Below them, a text box: "Or type a time, like fri 2pm". It reads plain
words with `parseTypedDate` (`src/lib/date-input.ts`, the task date picker's
parser) extended for times of day and relative times: `4pm`,
`tomorrow 8am`, `mon 10am`, `in 2 hours`, `in 30 min`, `tonight`,
`dec 9 2pm`. A line under the box shows what it read ("↩ to send tomorrow
at 8:00 AM") or "Not a time yet. Try 4pm or tomorrow 8am". Enter picks it.
A time in the past isn't accepted. A bare hour with no am/pm means the next
one coming up, and hours 1 to 6 mean afternoon.

Times show in the person's local time zone. Wording everywhere:

- Short, in rows and on the right of presets: `3:40 PM`, `Tomorrow 9:00 AM`,
  `Mon 9:00 AM`, `Dec 9, 2:00 PM`. Preset rows use the day name for
  tomorrow (`Sat 9:00 AM`) so "Tomorrow morning · Tomorrow 9:00 AM" never
  repeats itself.
- In a sentence: "today at 3:40 PM", "tomorrow at 9:00 AM",
  "Monday at 9:00 AM", "Dec 9 at 2:00 PM".

**Picking from the send button schedules at once,** like Slack and Gmail:
the message is written, so the box clears, the row appears in the strip,
and a toast says "Sends tomorrow at 9:00 AM" with **Undo** (which deletes
the row and puts the message back in the box, chips and all).

### 3. The + menu

`ChatAddMenu` gets a **Send later** row (icon `ClockArrowUp`) directly above
**Schedule this chat** (icon `Clock`, unchanged). Send later is this
message, once. Schedule this chat repeats. The row shows wherever the
queue does (`ChatCapabilities.messageQueue !== false`), so not in team chats.

Here the message often isn't written yet, so **picking a time arms the
box instead of sending:**

- A band across the top of the message box, using the existing
  `data-slot="composer-band"` pattern: clock icon, "Sends **tomorrow at
  9:00 AM**", then **Change** (reopens the picker) and × ("Send normally
  instead").
- The send button shows `ClockArrowUp` in the working color, tooltip
  "Schedule for tomorrow at 9:00 AM".
- The placeholder reads "Write the message to send tomorrow at 9:00 AM".
- Enter (or the button) schedules it, clears the box and the band, and
  shows the same toast. While armed, the send menu doesn't open: the band
  is the control.
- The armed time is composer state, kept and lost exactly as the draft text
  is.

### 4. In the queue strip

A scheduled message is a row in `MessageQueueStrip`:

- `ClockArrowUp` in place of `ListEnd`.
- Its time as a small outlined capsule button before Send now. Clicking it
  opens the picker titled "Change when it sends". A change shows a toast
  "Moved to Monday at 9:00 AM".
- Send now, Edit and Delete as today. Send now's tooltip: "Sends it now
  instead of tomorrow at 9:00 AM". Edit puts the message back in the box
  with its chips and arms the box with its time, so editing keeps the
  schedule unless the person clears the band.
- Order: plain queued messages first (they go after this turn), then
  scheduled ones by time.
- On a narrow strip (the existing `@container/queue` query, a phone or a
  slim panel) the time moves under the message text as a small line, so the
  text keeps its room. The three touch buttons stay.
- The strip shows whenever it has rows, idle or working, as today.

### 5. When it goes

At its time, once the chat is free, it goes out as the person's own message,
with its files, chips and app context, exactly as if typed then. Under the
bubble, a quiet line: "Sent later, at 9:00 AM". If the Home was off or
asleep and it went late, the line says so: "Sent at 11:20 AM, set for
9:00 AM", following the schedules' rule that late work still happens and
says it was late (`docs/trigger-schedules.md`).

The model gets the message text verbatim, with no preamble about being
scheduled. The person wrote it knowing when it would arrive.

### 6. The usage-limit line

When a turn stops on a provider limit, the line offers
**Continue at 3:40 PM**. One click schedules "Continue where you left off."
(editable before or after) for the resume time, as a scheduled row in the
strip. This is #77's card. How the two land is the main decision for review.

## Rules on the Home

### When a scheduled message goes

A scheduled message is **due** when `send_at <= now`. It goes when it is due
and the chat is quiet, by the queue's existing reading (`busy()` in
`message-queue.ts`: no turn, no background tasks, no coordination send on
its way).

- **Due while the chat works:** it waits, at the front of the line. When
  the chat goes quiet it goes before plain queued messages, since it's past
  its time and they never had one. It never cuts into a turn (no steering,
  no stop), unlike Send now.
- **Pause:** a Stop or a failed turn holds the plain queue
  (`lastTurnFinishedNormally`). **A due scheduled message is not held.**
  The person picked its time, so it doesn't need them again. This is also
  required for the limit case: a turn that stops on a usage limit is a
  failed turn, which pauses the queue, and "Continue at 3:40 PM" must still
  go. After it is sent, the queue follows its usual rule: if that turn
  finishes normally, the paused plain messages follow, the same as Send now
  on a paused row today ("Send one now, and the rest follow").
- **Restart:** the plain queue waits for the person after a restart. A
  scheduled message doesn't: it goes on the first tick after boot if due.
- **Refused at admission** (budget spent, a source it names is gone, the
  chat can't take messages): it isn't retried every minute. Its `send_at`
  is cleared, so it becomes an ordinary queued message held by the pause,
  and the chat gets the existing one error line ("Your scheduled message
  wasn't sent: … It's still in the queue."). The person decides.
- **Archived chat:** nothing sends into an archived chat. A scheduled
  message that comes due while its chat is archived has its `send_at`
  cleared and waits in the strip as an ordinary queued message for when the
  chat is opened again. Archiving means "done here", so a message firing on
  reopen would surprise.
- **Deleted chat:** the rows go with it (`ON DELETE CASCADE`, existing).
- **Connected-device chats:** as the queue today (`apiKeyId` on the row).
- **One at a time:** the existing per-chat `sending` set and
  `beginDispatchPreparation` apply unchanged, so the tick and a quiet edge
  can't send the same message twice. The row's id is the sent message's
  `chat_events` id (existing), so a restart between saving and leaving the
  queue can't send it twice either.

### The clock

No new timer. The scheduler's tick (`src/lib/scheduler/runner.ts`, every 60 s
under the scheduler lock, inside `perfScope('timer:scheduler')`) gets one
more step after triggers: list chats with a due scheduled message and ask
each one's queue to drain. Messages also drain on the existing edges (a turn
ends, the chat goes quiet, a message is queued), so a message that came due
mid-turn goes the moment the turn ends rather than on the next tick.

So a 9:00 AM message goes between 9:00 and 9:01, the same precision as
schedules. That's enough for every use above.

### Why not a trigger

Triggers already have one-time chat delivery (`target_kind: "session"`,
`kind: "at"`). A scheduled message doesn't use it because a trigger's message:

- arrives labeled `[from trigger <name> (<id>)]`, not as the person's message;
- can't carry files, chips, app context or the composer's document for Edit;
- shows in the Schedules window instead of beside the message box, where the
  person wrote it;
- is skipped or coalesced when the chat is busy, rather than waiting its turn;
- leaves a spent trigger row behind after it fires.

Agents scheduling their own check-ins keep using triggers. That is a
different thing (a wake-up, rightly labeled as one).

## Data and API

### Schema

One nullable column on `queued_messages` (migration generated by
drizzle-kit, `ADD COLUMN`, no table rebuild):

```ts
// When the Home sends it. Null for a message queued behind the current turn.
sendAt: text(),
```

Plus `index('idx_queued_messages_send_at').on(table.sendAt)` for the tick's
due lookup. The table is small (rows exist only while waiting), so this is
cheap either way. No default (a policy-free nullable fact). No new
`chat_events` column: the "Sent later" line reads a small object stored with
the message's existing JSON (the `raw` the queue already sends app context
in), `{ sentLater: { sendAt, sentAt } }`, so the 9 GB table never changes.

### Queries (`src/lib/db/queued-message-queries.ts`)

- `nextQueuedMessage(chatId)` returns plain rows only (`send_at IS NULL`),
  oldest first, as today.
- `nextDueScheduledMessage(chatId, now)`: earliest `send_at <= now`.
- `listChatsWithDueScheduledMessages(now)`: distinct chat ids, for the tick.
- `setQueuedMessageSendAt(chatId, id, sendAt | null)`: reschedule, or clear
  to make it a plain queued message.
- `listQueuedMessages` orders plain rows by id, then scheduled rows by
  `send_at`.

### Queue rules (`src/lib/sessions/message-queue.ts`)

- `queueMessage` accepts `sendAt` (ISO, must be at least 30 s in the future
  and within a year).
- `drainMessageQueue(chatId)` first sends a due scheduled message if the
  chat is quiet, regardless of the pause, then falls back to today's rule
  for plain rows.
- A refusal of a scheduled message clears its `send_at` (see Rules).
- `rescheduleQueued(chatId, id, sendAt)`.
- `QueuedMessageView` gains `sendAt: string | null`, so every screen's
  strip (the session stream's `queue` frame) shows times.

### tRPC (`messageQueue` router)

- `add` takes optional `sendAt`.
- New `reschedule { chatId, id, sendAt }`.
- `list`, `remove`, `sendNow` unchanged.

No new Ri action. The agent surface doesn't schedule the person's messages.

## Client

| Piece | Where |
| --- | --- |
| Send menu (working hover card + idle right-click / hold) | `src/components/executions/execution-composer.tsx`, menu content as a component in `src/components/chat-ui/queue/` |
| Picker (presets, typed time, in-place page) | `src/components/chat-ui/queue/send-later-picker.tsx` |
| Armed band + clock send button | `execution-composer.tsx`, `data-slot="composer-band"` |
| Routing | `composerSendRoute` gains `'later'` alongside `'send' / 'queue' / 'queue-and-send-now'` |
| Strip rows with a time | `src/components/chat-ui/queue/message-queue-strip.tsx` |
| + menu row | `src/components/chat-ui/add-menu/chat-add-menu.tsx` |
| "Sent later" line | the person's message in `src/components/chat-ui/messages/` |
| Hooks | `src/hooks/use-message-queue.ts` (`sendAt` on add, `useRescheduleQueued`) |
| Gallery | extend the `message-queue` example in `src/components/chat-ui/gallery/catalog.ts` with states: Scheduled, Picker, Armed box, Sent later |

The add with `sendAt` keeps `meta: { carriesInput: true }`, like any queue
add. Undo is a sonner toast action. Icons: `ClockArrowUp` for Send later
and scheduled rows. No sparkle or wand icons.

## Relationship to PR #77

PR #77 (`codex/schedule-resume-after-rate-limit`, open, checks green, not
reviewed) builds the usage-limit card: **Schedule resume** with an editable
"Continue" message, a time picked from the provider's reported reset plus a
minute, a re-check of usage windows right before sending (deferring if
another window is still exhausted, pausing if one has no reset), Cancel, and
"continuing manually makes the resume obsolete". Its harness detection
(Claude quota errors, Codex terminal usage errors, Antigravity
`rate_limited`) and timing (`rateLimitResumeTiming`,
`rateLimitResumeBlock`, `isChatRateLimitFailure`) are exactly what this
spec's "When Claude resets" preset and limit line need.

It delivers through a one-time session trigger, adding
`triggers.resume_event_id` in migration `0044_rate_limit_resume`. With Send
later, that would leave two ways to "send this chat a message later", which
show in different places (strip vs. Schedules window) and arrive
differently (the person's message vs. `[from trigger …]`).

**Recommendation: one mechanism.** Before #77 merges, move its delivery onto
Send later and keep everything else:

- "Schedule resume" creates a scheduled queue row bound to the failure
  event, instead of a trigger. The binding is a second nullable column,
  `queued_messages.resume_event_id`, replacing `triggers.resume_event_id`.
- #77's pre-send check runs in the drain for bound rows: re-read usage,
  move `send_at` later if a window is still exhausted, clear `send_at`
  (waiting for the person) if no reset is known. Its card keeps showing the
  time and Cancel (which deletes the row), and the row also shows in the
  strip.
- A message the person sends in that chat deletes a bound row that is still
  waiting (#77's "obsolete" rule).
- The card's message arrives as the person's own.

Order: land Send later's queue column and drain first, then rebase #77 onto
it (its migration renumbers and targets `queued_messages`). This costs #77 a
rework of its delivery half. The alternative, merging #77 now and converging
later, ships migration 0044 to every Home (immutable once applied, so its
column stays or needs a forward migration to drop) and lives with two
delivery paths in the meantime.

## Schedule this chat

Its dialog offers **At** (one time) among its kinds. Once Send later exists,
At on a same-chat schedule is a second way to do the same thing, with the
trigger's labeling. Recommendation: the in-chat dialog drops At when the
schedule sends into this chat (kinds `every` and `cron`), and keeps it when
"Start a new chat each time" is on, which is a different thing (a fresh chat
at a set time). The Schedules window is unchanged.

## Guide

`guide/concepts/chats.md`, "Talking to a running chat": a short paragraph
after the queue's, covering Send later from the send button and the +, the
time in the strip, that it goes even when the queue is paused, and the
limit line. `guide/concepts/schedules-and-heartbeat.md`: one sentence
pointing one-off messages to Send later, and the At change.
`guide/guides/keyboard-shortcuts.md` only if a shortcut is added. Website
voice: no dashes or semicolons.

## Tests

- **Parser:** every phrase in the picker section, past times, bare hours,
  rollovers (tonight after 9 PM, a weekday that is today).
- **Queue rules** (`message-queue.test.ts`): due goes when quiet; not due
  stays; due while busy waits and goes before plain rows on the quiet edge;
  a due message goes while the queue is paused; plain rows follow only if
  its turn finishes normally; refusal clears `send_at` and writes one error
  line; archived clears `send_at` and doesn't send; reschedule; restart with
  an overdue row sends on the first tick; the late caption.
- **Tick:** `runTick` drains due chats and stays inside the lock; a slow
  send doesn't block triggers.
- **Strip and composer** (browser tests beside
  `execution-composer-queue.browser.test.ts`): idle right-click menu,
  working hover menu with three rows, picker presets and typed time,
  schedule at once from send with Undo, + arms and Enter schedules, Edit
  keeps the time, narrow strip puts the time under the text, touch hold.
- **Gallery:** the new states render on desktop and phone, light and dark.
- **Migration:** generated, applies to a populated Home copy with queued
  rows, `foreign_key_check` clean.

## Out of scope

- Repeating messages (Schedule this chat).
- Team chats (no queue there yet, `team_chat_turns` instead).
- Scheduling into another chat, or from the agent surface.
- Notifications when a scheduled message goes (the chat's normal Unread and
  status line already cover the reply).

## Open questions

1. **#77:** rework its delivery onto Send later before it merges
   (recommended), or merge it now and converge later?
2. **Pause bypass after a Stop:** a due scheduled message goes even after
   the person pressed Stop (recommended, needed for the limit case), or a
   Stop holds scheduled messages too, except ones bound to a limit?
3. **Shortcut:** none in v1 (recommended, it's a weekly action and the menu
   is one right-click away), or one in `HOTKEYS` shown in the menu?
4. **"New" tag** on the new menu rows, as in the mockup: drop it
   (recommended, Ri doesn't use the pattern elsewhere)?
5. **At in Schedule this chat:** drop it for same-chat schedules
   (recommended) or keep both?
