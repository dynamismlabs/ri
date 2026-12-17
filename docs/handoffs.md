# Handoffs: making finished work quick to check

Status: current design, revised December 8 and 9, 2026. It replaces the record-keeping surface of the durable results pilot ([spec](durable-results-spec.md), [pilot](durable-results-pilot.md), [personal](durable-results-personal.md)). Storage, actions, AI review and retention from those documents still apply.

## Why it changed

Handoffs shipped in October behind two switches that were off by default, and no Home ever turned them on. On November 30 they were turned on in the owner's Home. In five hours agents saved 81 handoffs across 25 chats, so agents do make them on their own (78 came from Codex, and most Claude chats that day were at their usage limit). The cards didn't help with checking the work:

- They were engineer reports. Most ran 1,000 to 4,000 characters and several ran 8,000 to 15,000, full of commit and deployment IDs.
- 17 of 81 had a screenshot. None of the 126 links was a link to try the work (97 were GitHub). None said how to check the work.
- Every handoff was followed by a final message that said the same thing again, shorter and usually better.
- The card was saved mid-turn, so it sat above the final message, and it rendered as a small loading box that then grew. Both moved the transcript.
- Nobody pressed Accept, Request changes or Dismiss. The person replied in the chat instead.

The instructions caused much of this. They told agents not to "create extra artifacts", called live previews unreliable, and never asked for plain language or for steps to check the work.

## What a person needs

Agents produce work faster than a person can check it, so the person's attention is the scarce part. Coming back to a finished chat, they need to answer one question: do I understand this well enough to let it go, or to redirect it?

The December 8 revision came from how the owner actually answered handoffs. In the first week (Dec 1 to 8, 696 handoffs), 78 asked to merge, land, deploy or publish. Of the 61 the owner answered, 16 replies were a plain go. Most of the other 45 were about understanding it ("tldr in plain english, what's next?", "What's Charts Worker?"), questioning a choice the agent made ("Do you think that was the right call?", "did you add that?"), or steering ("Remove this line too", "Same for api"). Almost none said a check failed, and **Didn't work** was never pressed. The next-step button was offered 196 times and never pressed, which the owner put down to a busy card where actions didn't look like buttons.

So a handoff is for understanding and steering first, checking second. In order:

1. Open it: the app running locally, a link that opens on any device, the PR and its live checks.
2. See it: screenshots.
3. The calls the agent made without asking, which is where the person steers.
4. The checks only the person can make, often none.
5. What happens next: one go step, or a decision between options.
6. What the agent verified and couldn't, and the technical record, behind one button.

## The design

**The final message is the answer, and the handoff never replaces it.** The handoff renders at the end of its turn, after the final message, whether the turn is live or done (`placeHandoffsLast` in `src/components/chat-ui/activity/transcript-grouping.ts`). A turn ends where the harness says it does (`turnEndIds`, from the stored `result` rows), not at the person's next message: an agent carries on by itself when a subagent or a timer comes back, and that work goes below the card rather than between it and its message. Its buttons stay live meanwhile, since nobody has answered it. In a chat it renders nothing until it has loaded, so it appears once at full size. Agents are told to write the final message as if there were no handoff, every finding and decision included, and never to point at the handoff for them. The card drops its headline and moves its body behind **Show details** only when the turn's final message is at least as long as that body (`handoffSummaryInMessage`). A message that just points at the handoff keeps the summary on the card.

Why: the first instructions asked for "a short plain-English final message" and told agents not to repeat the handoff in it. Codex followed that literally. In the week of December 1, 271 of its 445 final messages were shorter than the handoff's own body, against 30 of 223 for Claude. On December 9 a Codex review of PR #138 ended with "Findings and regression evidence are in the handoff", and the owner had to ask "Tell me in the chat". Duplicating a summary costs a few lines. Hiding a finding costs a wrong merge.

**Every action looks like a button.** Filled with an edge (`handoff-card.css`, hooked by `data-handoff`, since Ri's Button owns `data-slot`). Nothing appears only on hover, and there is no ⋯ menu. Its page link sits under **Show details**.

**The parts** are optional fields on `report_result`, stored together as `work_results.walkthrough` (JSON, so new parts need no migration): `try_it`, `calls`, `steps` (each with `expect`), `checked`, `not_checked`, `next_step` (`label` and the `message` sent as the person's reply), `decision` (`question` and two to four `options`, each with `label`, `detail`, `message` and at most one `recommended`) and `details`. Each renders only when present.

- **Links.** A local address (`isLocalAddress`) shows only when the page runs on that computer (`clientIsHost`). Elsewhere it's left out, and if it was the only way in the card says where it opens. The chat's PR shows its live checks when its head is the commit the handoff saved, and Ri adds the PR when the agent didn't link it.
- **Calls the agent made.** Each with what it means for the person, and **Change this** to start a reply about it.
- **Check it yourself.** Numbered, each with what the person should see, and **Didn't work** to start a reply.
- **Show details.** What the agent checked and couldn't test as plain lists (never empty circles that read as unfinished work), the summary, the technical record, and a link to the handoff on its own.
- **The bottom of the card** is what the person can say next. One go step is the primary button. A decision shows as **Your decision**: the question, each option as a large button with what it means, the recommended one marked, and "Something else? Reply below." Both show only while nothing the person said came after the handoff, and not while its turn is still running.

**Reviews by another agent** are a button, **Have another agent review the code** (or **check this** for work that isn't code), never "second review", which implies a first. A separate read-only agent inspects the work against the original request. Its status and findings show next to the button. Running one on every handoff is the per-agent **Review before handoff** switch, off by default because each review costs time and plan usage, and harnesses are adding their own review commands.

**Reading saved ones.** Handoffs are read where you are, never on a page you leave for (`ResultsBrowser` in `src/components/results/`): a list of titles and times, newest first, and the one you pick with a way back. A chat's own are **Results** in its Tools, beside the chat, and links to a handoff in its messages open there too. Anywhere else they open in the Results window: **Saved results** in ⌘K, a task's **All results**, an AI review in the top bar. `ResultLink` picks the place, and stays a real link, so ⌘-click and pages without the window (`/results/<id>`, a task's own page) still work.

**One current handoff per chat.** A handoff saved with `supersedes_id` records it on its chat event (`raw.supersedesId`), so the transcript folds the replaced one to a line before any card loads. Older events without that field fold once their saved successor is known.

**What agents are told** lives in `src/lib/work-results/instructions.ts`. Every turn carries a short rule. `get_handoff_context` returns the method: spend agent effort to make the check cheap, run the work and give both an **Open locally** and an **Open remotely** link, crop screenshots to what changed, name the real judgment calls, keep person checks to what only the person can do, fold the rest, and ask a decision as buttons instead of in the final message.

**On by default.** `handoffsEnabled` and `aiReviewEnabled` are on unless set to `false` (`src/lib/work-results/capabilities.ts`). The switches in Settings, General remain as the way to turn them off.

## Next

The final message, the status line and the handoff still overlap at the end of a turn. Since the next step and decision are structured, they could later answer from the needs-you list or a notification without opening the chat. The status line and the handoff could then become one record per turn, shown as a row in lists and as this card in the chat.

## Removed

The card's Accept, Dismiss, Request changes, Update handoff, Accept and complete, reviewer picker, review focus field, "Saved by" line and provenance block, and the per-message Save as handoff and Prepare handoff buttons. The client code behind them (`result-feedback.tsx`, `result-completion-action.tsx`, `completion-retry.ts`, `output-handoff-actions.tsx` and their hooks) is deleted. The server routes and tables for decisions, completion and preparing a handoff remain, so earlier decisions stay readable on a handoff's page, with feedback delivery retry. Removing those routes is a separate cleanup.

On December 8 the card's ⋯ menu went too. Its page link moved under **Show details**, and **Review with AI** became the review button on the card. Hover-only **Didn't work** became a visible button, and the empty circles for what wasn't checked became a plain list under **Show details**.

## Checking it

- Gallery: the **Handoffs** example has five states: a change to check, a decision for you, findings, replaced by a newer one, and its own page.
- Tests: `transcript-grouping.test.ts` (placement, fold, next step, offer), `result-renderer.test.ts` (card contents by placement), `results-browser.browser.test.ts` (reading saved ones in place), `result-actions.test.ts` (saving the parts, conflicts, refused links, replaced events), `capabilities.test.ts` and `adapter.instructions.test.ts` (on by default, guidance delivery).
