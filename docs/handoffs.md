# Handoffs: making finished work quick to check

Status: current design, December 2026. It replaces the record-keeping surface of the durable results pilot ([spec](durable-results-spec.md), [pilot](durable-results-pilot.md), [personal](durable-results-personal.md)). Storage, actions, AI review and retention from those documents still apply.

## Why it changed

Handoffs shipped in October behind two switches that were off by default, and no Home ever turned them on. On November 30 they were turned on in the owner's Home. In five hours agents saved 81 handoffs across 25 chats, so agents do make them on their own (78 came from Codex, and most Claude chats that day were at their usage limit). The cards didn't help with checking the work:

- They were engineer reports. Most ran 1,000 to 4,000 characters and several ran 8,000 to 15,000, full of commit and deployment IDs.
- 17 of 81 had a screenshot. None of the 126 links was a link to try the work (97 were GitHub). None said how to check the work.
- Every handoff was followed by a final message that said the same thing again, shorter and usually better.
- The card was saved mid-turn, so it sat above the final message, and it rendered as a small loading box that then grew. Both moved the transcript.
- Nobody pressed Accept, Request changes or Dismiss. The person replied in the chat instead.

The instructions caused much of this. They told agents not to "create extra artifacts", called live previews unreliable, and never asked for plain language or for steps to check the work.

## What a person needs

Agents produce work faster than a person can check it, so the person's attention is the scarce part. Coming back to a finished chat, they need to answer one question: is this right, and can I let it go? In order of how directly each part shows the work:

1. Use it: the app running locally, a Beamd link, a preview, staging.
2. See it: screenshots.
3. What changed for them, in plain English.
4. How to check it, and what the agent already checked and couldn't.
5. The technical record, folded.

The person reviews the work, not the report. The report is the shortest path to the work.

## The design

**A handoff is the turn's answer.** It renders at the end of its turn, after the final message, whether the turn is live or done (`placeHandoffsLast` in `src/components/chat-ui/activity/transcript-grouping.ts`). In a chat it renders nothing until it has loaded, so it appears once at full size. When the turn has a final message, that message is the summary and the card moves its own body into Details (`HandoffPlacement.summarized`).

**The parts** are optional fields on `report_result`, stored together as `work_results.walkthrough` (migration 0044): `try_it`, `steps` (each with `expect`), `checked`, `not_checked`, `next_step` (`label` and the `message` sent as the person's reply) and `details`. `title`, `body`, `attachments` and `links` keep their meaning, with title and body now asked for in plain English. A handoff with none of the parts stores `null` and renders as before, minus the removed controls.

**Responding happens in the chat.**

- The next step is one button that sends the agent's prepared reply. It shows only while nothing the person said came after the handoff, and not while its turn is still running.
- **Didn't work** on a step puts `Step N didn't work ("..."). What I saw: ` in that chat's message box.
- The ⋯ menu opens the handoff's own page, and offers **Review with AI** when AI review is on.

**One current handoff per chat.** A handoff saved with `supersedes_id` records it on its chat event (`raw.supersedesId`), so the transcript folds the replaced one to a line before any card loads. Older events without that field fold once their saved successor is known.

**No buttons under messages.** Save as handoff and Prepare handoff are gone. The owner couldn't tell when to use either one, so nobody else would. Agents hand off on their own, and when one doesn't, the person asks for it in the chat like anything else.

**What agents are told** lives in `src/lib/work-results/instructions.ts`. Every turn carries a short rule. `get_handoff_context` returns the method: spend agent effort to make the check cheap, run the work and give a local address and, when `beamd` is installed, a Beamd link, capture screenshots (the agent browser can't open local addresses, so use the Beamd link or the agent's own browser tooling), write the steps and be honest about what wasn't checked.

**On by default.** `handoffsEnabled` and `aiReviewEnabled` are on unless set to `false` (`src/lib/work-results/capabilities.ts`). The switches in Settings, General remain as the way to turn them off.

## Removed

The card's Accept, Dismiss, Request changes, Update handoff, Accept and complete, reviewer picker, review focus field, "Saved by" line and provenance block, and the per-message Save as handoff and Prepare handoff buttons. The client code behind them (`result-feedback.tsx`, `result-completion-action.tsx`, `completion-retry.ts`, `output-handoff-actions.tsx` and their hooks) is deleted. The server routes and tables for decisions, completion and preparing a handoff remain, so earlier decisions stay readable on a handoff's page, with feedback delivery retry. Removing those routes is a separate cleanup.

## Checking it

- Gallery: the **Handoffs** example has four states: a change to check, findings, replaced by a newer one, and its own page.
- Tests: `transcript-grouping.test.ts` (placement, fold, next step, offer), `result-renderer.test.ts` (card contents by placement), `result-actions.test.ts` (saving the parts, conflicts, refused links, replaced events), `capabilities.test.ts` and `adapter.instructions.test.ts` (on by default, guidance delivery).
