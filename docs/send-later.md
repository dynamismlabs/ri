# Send later

Status: built (2026-11-30), on branch `send-later`. Extends the message
queue (`docs/message-queue.md`) and replaces PR #77 (Schedule resume after a
rate limit), whose delivery moves onto this. Clickable mockup of the composer
parts: `personal/send-later-mockup/index.html` on the AI Mac Mini. Its eight
steps are moments of one design. Its step 8 (a "Continue at 3:40 PM" button)
is replaced by the automatic limit resume below.

## Summary

A person can write a message now and have their Home send it to the chat at
a time they pick. A scheduled message is a queued message with a time: it
waits in the same strip above the message box, has the same Send now, Edit
and Delete, is kept in the same table on the Home, and goes out through the
same send path, as the person's own message.

The usage-limit resume is the same thing, started by Ri: when a turn stops
on a provider limit with a known reset, Ri queues "Continue where you left
off." for one minute after the reset, on its own, as Claude does. The limit
line in the transcript has a checkbox, on by default, to turn that off.

Ways in, with no new permanent button:

1. **The send button's menu.** While the chat works (or waits out a limit),
   hovering send shows Queue and Send now. Send later is a third row. While
   the chat is idle, right-click (or press and hold on a phone) opens the
   same menu with Send and Send later.
2. **A Send later row in the + menu,** for people who never right-click.
3. **The limit line,** automatic, with its checkbox.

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
three "resume after Claude's limit resets" schedules. Each arrived as
`[from trigger …]` rather than as the owner's message, and setting them up
took a turn. The owner's history also has a Claude chat that hit its weekly
limit and moved to Codex.

## What the person sees

### 1. The send button's menu

The send arrow looks the same as today. Its menu answers one question,
"when does this message go?"

| Chat | How it opens | Rows |
| --- | --- | --- |
| Working, or waiting out a limit | Hover (existing `HoverCard`), or right-click / hold | Queue ↩ · Send now ⌘↩ · **Send later ›** |
| Idle, with text | Right-click, or press and hold on a touch screen | Send ↩ · **Send later ›** |
| Empty box, or Stop showing | Nothing new | |

- The idle send button's tooltip gains a second line, "Right-click to send
  later". Touch screens show no tooltip, and the hold is the phone's
  ordinary long-press.
- Hold is 450 ms of pointer-down on a touch pointer. The release that ends a
  hold doesn't also send. The button sets `-webkit-touch-callout: none` and
  `user-select: none` so iOS doesn't offer text selection.
- No keyboard shortcut in v1. No "New" tags.

### 2. The time picker

Choosing Send later turns the same popover into the picker in place, with a
back arrow. It isn't a side submenu, because Radix's side submenus open only
sideways and run off a phone screen (why the + menu has none).

Presets, each showing its exact time on the right:

| Preset | Shown when | Time |
| --- | --- | --- |
| When Claude resets (the chat's engine) | The chat is waiting out a limit with a known reset | reset + 1 minute |
| In 1 hour | Always | now + 60 min |
| Tomorrow morning | Always | 9:00 AM tomorrow |
| Monday morning | When Monday isn't tomorrow | 9:00 AM next Monday |

Below them, a text box: "Or type a time, like fri 2pm". It reads plain words
with chrono, as the task date picker does (`src/lib/date-input.ts`), for times:
`4pm`, `tomorrow 8am`, `mon 10am`, `in 2 hours`, `in 30 min`, `tonight`,
`dec 9 2pm`. A line under the box shows what it read ("↩ to send tomorrow at
8:00 AM") or "Not a time yet. Try 4pm or tomorrow 8am". Enter picks it. A
time in the past isn't accepted. A bare hour with no am/pm means the next one
coming up, and hours 1 to 6 mean afternoon.

Times show in the person's time zone. Short in rows (`3:40 PM`,
`Tomorrow 9:00 AM`, `Mon 9:00 AM`, `Dec 9, 2:00 PM`), and in a sentence
elsewhere ("today at 3:40 PM", "tomorrow at 9:00 AM", "Monday at 9:00 AM").

**Picking from the send button schedules at once,** like Slack and Gmail:
the message is written, so the box clears, the row appears in the strip,
and a toast says "Sends tomorrow at 9:00 AM" with **Undo** (which deletes
the row and puts the message back in the box, chips and all).

### 3. The + menu

`ChatAddMenu` gets a **Send later** row (icon `ClockArrowUp`) directly above
**Schedule this chat** (icon `Clock`, unchanged). Send later is this message,
once. Schedule this chat repeats. The row shows wherever the queue does
(`ChatCapabilities.messageQueue !== false`), so not in team chats.

Here the message often isn't written yet, so **picking a time arms the box
instead of sending:** a band across the top of the message box
(`data-slot="composer-band"`) says "Sends **tomorrow at 9:00 AM**" with
**Change** and ×, the send button shows `ClockArrowUp`, and Enter schedules
it. The armed time is composer state, kept and lost as the draft text is.

### 4. In the queue strip

A scheduled message is a row in `MessageQueueStrip` with `ClockArrowUp` in
place of `ListEnd` and its time as a small button before Send now. Clicking
the time opens the picker titled "Change when it sends". Send now, Edit and
Delete as today. Edit puts the message back in the box and arms the box with
its time. Order, the order they really go: what waits out a usage limit
first (the plain queue is held until its turn finishes), then plain queued
messages, then scheduled ones by time. On a narrow strip the time moves
under the message text.

### 5. When it goes

At its time, once the chat is free, it goes out as the person's own message,
with its files, chips and app context. Under the bubble, a quiet line:
"Sent later, at 9:00 AM", or, if the Home was off and it went late, "Sent at
11:20 AM, set for 9:00 AM" (late work still happens and says so, as with
schedules). The model gets the text verbatim, with no preamble.

### 6. When a usage limit stops a turn

The turn's limit message becomes a **limit line** in the transcript. For the
chat's current limit it reads, with Claude's 5-hour window as the example:

> Claude's 5-hour limit stopped this turn. It resets at 11:40 PM.
> [✓] Continue when it resets

- **Automatic by default.** On a limit stop with a known reset, Ri queues
  "Continue where you left off." for reset + 1 minute, as a scheduled row in
  the strip (the clock icon, its time clickable, Send now, Edit, Delete).
  The checkbox shows whether that row exists. Unchecking deletes the row,
  and deleting the row unchecks the box. The checkbox acts on this chat
  only, for the rest of this wait (`limit_state.autoContinue`): people
  uncheck it because this chat is done, and a chat they walked away from
  must still carry on. The default for every chat is a Settings switch under
  Models, Usage & budget: "Continue chats after usage limits"
  (`user_state.limit_auto_continue`, read `?? true`).
- **A limited chat is waiting, like a working chat.** Until the reset, Enter
  queues and ⌘Enter sends now. The placeholder reads "Claude resets at
  11:40 PM. Your message will wait." The first message the person queues
  during the wait replaces the generic Continue and takes its time (and if
  there is no Continue, it takes the reset time anyway). Later ones queue
  behind it.
- **The next attempt is the check.** Ri doesn't re-read usage before
  sending. If the Continue hits a limit again, the new failure re-arms it at
  its own reset. After Ri's third attempt meets the limit with no finished
  turn, Ri stops re-arming and says so on the line ("Ri stopped retrying
  after 3 limits in a row."), leaving it to the person. Only Ri's own
  Continue attempts count: the person trying now, or a schedule firing during
  the wait, uses none of the three. The box still works.
- **A finished turn ends the wait.** When a turn finishes normally after the
  failure (say the person sent now and the limit had in fact passed), the
  limit is over: the generic Continue is deleted, and a message of the
  person's that was waiting for the reset becomes an ordinary queued message,
  which goes next.
- **Unknown reset** (Antigravity's Gemini today): no checkbox. "Gemini didn't
  say when it resets." with **Pick a time**, which opens the picker and
  queues the Continue at that time (then the checkbox shows).
- **Reset already passed** with nothing queued: "It reset at 8:00 PM." with
  **Continue**, which sends "Continue where you left off." now. With the
  Continue still queued but due, the line says "Continuing now".
- **Long waits offer switching engine.** When the reset is two hours or more
  away (or unknown, with nothing waiting) and another engine is signed in on
  a subscription, the line also offers **Switch to Codex** (or the other
  signed-in engine). It starts a new chat on that
  engine in the same folder, as the model menu's switch does, with its box
  prefilled: "Continue the work from the chat "<label>", which Claude's
  limit stopped. Read its recent messages first." The person sends it or
  edits it.
- Earlier limit messages in the transcript (not the current limit) show as
  the plain line without controls.

Limit names: Claude's `rateLimitType` gives "5-hour limit", "weekly limit",
"weekly Opus limit", "weekly Sonnet limit". Otherwise "usage limit". Engine
names on the line: Claude, Codex, Gemini (Antigravity's quota is Google's).

## Rules on the Home

### When a scheduled message goes

A scheduled message is **due** when `send_at <= now`. It goes when it is due
and the chat is quiet, by the queue's existing reading (`busy()`: no turn, no
background tasks, no coordination send on its way).

- **Due while the chat works:** it waits, at the front of the line, and goes
  when the chat goes quiet, before plain queued messages. It never cuts into
  a turn.
- **Pause:** a Stop or a failed turn holds the plain queue. A due scheduled
  message is not held: the person (or the limit resume) picked its time.
  This is required for the limit case, since a limit stop is a failed turn.
  After it is sent, the queue follows its usual rule: if that turn finishes
  normally, the paused plain messages follow.
- **Restart:** a scheduled message goes on the first tick after boot if due.
- **Refused at admission** (budget spent, a named source gone): it isn't
  retried every minute. A person's message has its `send_at` cleared, so it
  becomes an ordinary queued message held by the pause, and the chat gets one
  error line. The person decides. Ri's own Continue is deleted instead, with
  its own error line.
- **Archived chat:** nothing sends into an archived chat. A person's
  scheduled message that comes due there has its `send_at` cleared and waits
  as an ordinary queued message for when the chat is opened again. Ri's
  Continue is deleted: kept as a plain message, it would go into whatever the
  chat does next, long after its limit (the #85 review's S2).
- **One at a time, never twice:** the existing per-chat `sending` set and
  `beginDispatchPreparation` apply, and the row's id is the sent message's
  `chat_events` id. A row becomes a chat message only in the step that hands
  it to the send path, so a row deleted before then leaves nothing in the
  chat (PR #77's phantom "Continue" can't happen).

### The limit, step by step

When a turn ends (`turn_result` in `executor/apply.ts`):

- **Failed, with a limit failure in the turn** (a `rate_limit` row with
  `toolIsError`, written by the runner, after the turn's user message): Ri
  records the chat's limit (`chat_sessions.limit_state`: the failure's id,
  its reset or null, the limit's name, how many of Ri's attempts met the
  limit, and the checkbox's choice for this wait), then arms:
  - a row already waiting for the previous limit (the person's message or
    the Continue) is re-bound to this failure with the new reset time;
  - otherwise, if the reset is known, Continue is on for this chat (its
    checkbox, else the Settings default) and Ri has tried fewer than three
    times, the Continue row is queued.
- **Finished normally:** the limit is cleared. The generic Continue is
  deleted, and the person's messages bound to the limit become plain queued
  messages, which the queue sends next.
- Stopped turns and other failures change nothing.

### Where the reset comes from

The provider's error, read when the limit is recorded. No usage re-read and
no account matching: the next attempt is the check.

- **Claude:** the limit arrives as an assistant row with `raw.error ===
  'rate_limit'` and `raw.api_error_params.rate_limit_info.resetsAt` (Unix
  seconds), with `rateLimitType`. Its text ("resets 2:40pm
  (America/Denver)") is a fallback.
- **Codex 0.171:** the `error` notification's `TurnError` has no reset field.
  Its text says "…try again at 3:15 PM." (same day) or "…try again at Nov
  28th, 2026 3:15 PM.", in the local time of the machine running Codex, or
  "Try again later.". Ri parses the text, and for the last case uses the live
  session's latest rate-limit snapshot (primary and secondary `resetsAt`).
  Ri reads the clock time in the Home's zone, so a chat on a connected device
  in another zone is off by the difference. The next attempt is the check,
  so an early Continue just meets the limit and moves to the new reset.
  `codexErrorInfo: rateLimitExceeded` is the short per-minute limit, not a
  usage stop, so it never arms.
- **Antigravity (agy 1.5.18):** agentex classifies `rate_limited` and passes
  only the message text, so the reset is unknown ("Pick a time"). Google's
  `quotaResetDelay` is in agy's error metadata: surfacing it on agentex's turn
  result is a follow-up that turns Gemini into the known-reset case.

### The clock

No new timer. The scheduler's tick (`src/lib/scheduler/runner.ts`, every 60 s)
gets one more step after triggers: list chats with a due scheduled message and
ask each one's queue to drain. Messages also drain on the existing edges (a
turn ends, the chat goes quiet, a message is queued). A 9:00 AM message goes
between 9:00 and 9:01.

### Why not a trigger

A trigger's message arrives labeled `[from trigger …]`, can't carry files,
chips or app context, shows in the Schedules window instead of beside the
message box, is skipped or coalesced when the chat is busy, and leaves a spent
trigger row behind. Agents scheduling their own check-ins keep using triggers.

## Data and API

### Schema (one generated migration, `ADD COLUMN` only, no rebuilds)

- `queued_messages.send_at` text, nullable: when the Home sends it. Null for
  a message queued behind the current turn. Indexed for the tick.
- `queued_messages.limit_event_id` text, nullable: the limit failure this
  message waits out. A plain id (the chat's deletion removes both).
- `queued_messages.automatic` boolean, nullable: Ri wrote it (the limit's
  Continue). The creator always sets it. Null on rows from before.
- `chat_sessions.limit_state` JSON, nullable: `{ eventId, resetAt, limit,
  stops, at, autoContinue? }` while the chat waits out a limit.
- `user_state.limit_auto_continue` boolean, nullable: the Settings default,
  read `?? true`.

PR #77's `triggers.resume_event_id` (its migration 0044) is not shipped.

The "Sent later" line reads `sentLater: { sendAt, afterLimit? }` stored in
the sent message's `raw`, lifted onto the DTO, only for a message that
really waited (not the limit line's Continue, sent on the click). Ri's
Continue also carries `limitContinue: true`, so a limit that stops it again
counts toward the three attempts. No `chat_events` column changes.

### Queue rules (`src/lib/sessions/message-queue.ts`, `chat-limit.ts`)

- `queueMessage` accepts `sendAt`. While the chat waits out a limit with a
  known reset, the first message queued takes the limit's time and binding,
  replacing the generic Continue.
- `drainMessageQueue` first sends a due scheduled message if the chat is
  quiet, regardless of the pause, then plain rows by today's rule.
- `rescheduleQueued`, `setChatLimitAutoContinue` (the checkbox, and Pick a
  time, which passes the time), `continueAfterLimit` (the Continue button).
- `listQueue` returns `{ messages, limit }`, and the session stream's `queue`
  frame carries both, so every screen sees the same strip, line and box.
- `chat-limit.ts` is light (queries and the bus only), because `apply.ts`
  must not import the send path.

### tRPC (`messageQueue` router)

`list` (new shape), `add` (optional `sendAt`), `remove`, `sendNow` as today,
plus `reschedule`, `setLimitAutoContinue`, `continueAfterLimit`. No new Ri
action: the agent surface doesn't schedule the person's messages.

## Kept from PR #77

- `src/lib/harness/rate-limit-failure.ts` (detection), without `turn/failed`
  (Codex 0.171's app-server has no such method) and without arming on
  `rateLimitExceeded`.
- `rateLimitResetFromEvent` (`src/lib/harness/rate-limit-reset.ts`), plus
  Codex's "try again at" text. Not kept: `recoveryRateLimits`,
  `sameRateLimitAccount` and `codexWindows` (dead for real failures, whose
  method is `error`), and the per-failure account context.
- The `src/lib/runner/parse.ts` changes (limit rows become `rate_limit` rows
  with `toolIsError`, overage notices aren't throttles, Codex error text
  fallbacks).
- The Antigravity `rate_limit` row in `local-runner.ts`.
- Not kept: its `mergeRateLimits` change (a regression: the first live Claude
  update after a full usage read dropped the weekly window from the Usage
  pill), its usage re-check before sending (it never ran for Claude or Codex:
  agentex stamps `authContextId` only on its own copy, Claude reports no
  account id, and sessionless reads get a fresh id each time), and "a message
  the person sends deletes the waiting resume" (reproduced bug: while still
  limited, that message fails, the resume is gone, and nothing continues the
  chat).

## Client

| Piece | Where |
| --- | --- |
| Send menu, picker, armed band, limited box | `src/components/executions/execution-composer.tsx`, menu and picker in `src/components/chat-ui/queue/` |
| Routing | `composerSendRoute` gains the limited wait |
| Strip rows with a time | `src/components/chat-ui/queue/message-queue-strip.tsx` |
| + menu row | `src/components/chat-ui/add-menu/chat-add-menu.tsx` |
| Limit line | `src/components/chat-ui/activity/limit-line.tsx`, in place of the plain `rate_limit` row for the current limit |
| "Sent later" line | the person's message bubble |
| Hooks | `src/hooks/use-message-queue.ts` |
| Gallery | the `message-queue` example gains Scheduled and Limit states |

## Guide

`guide/concepts/chats.md`: Send later after the queue's paragraph, and a
short "When a usage limit stops a chat" part.
`guide/concepts/schedules-and-heartbeat.md`: one sentence pointing one-off
messages to Send later. Website voice: no dashes or semicolons.

## Tests

- Reset parsing: Claude's `resetsAt` and zone text, Codex's "try again at"
  (same day and dated), "Try again later." with and without a snapshot,
  `rateLimitExceeded` never arming (PR #77 review R5).
- Queue rules: due goes when quiet; due while busy waits and goes before
  plain rows; due goes while paused; refusal clears `send_at`; archived
  clears it; reschedule; the late caption.
- The limit: a stop arms the Continue at reset + 1 minute; the checkbox
  default off arms nothing; a message queued during the wait replaces the
  Continue; a message sent now during the wait that fails again re-arms
  rather than dropping it (review R1); three stops stop re-arming; a finished
  turn clears the limit and frees the person's message; a deleted row leaves
  nothing in the chat (review R2).
- Tick, router, composer routing, strip and limit line, gallery states.

## Out of scope

- Repeating messages (Schedule this chat), team chats, scheduling into
  another chat or from the agent surface, notifications when a scheduled
  message goes.
- Gemini's known reset (needs the agentex change above).

## Open questions

1. **At in Schedule this chat:** once Send later exists, a one-time At on a
   same-chat schedule is a second way to do the same thing. Drop it there
   (recommended), keeping it for "Start a new chat each time"?
