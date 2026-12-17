'use client';

import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronUp, ExternalLink, GitPullRequest, Globe, Loader2, Monitor, ScanSearch, Signpost, Square, User } from 'lucide-react';
import { changeAttributes } from '@/lib/client/pull-navigation';
import { attachmentUrl } from '@/lib/attachments/view';
import { HomeLink } from '@/components/home/home-link';
import { Button } from '@/components/system/button';
import { ChoiceRow } from '@/components/system/choice-row';
import { StatusBadge } from '@/components/system/status-badge';
import { Tip } from '@/components/ui/tip';
import { MessageFileChip } from '@/components/chat-ui/artifacts/message-file-chip';
import { MessageFileStrip } from '@/components/chat-ui/artifacts/message-file-strip';
import { PREVIEW_HOST_ATTRIBUTE } from '@/components/chat-ui/artifacts/artifact-preview-store';
import { composerTarget, composerWithin } from '@/components/chat/editor/composer-focus';
import { useSendMessage } from '@/hooks/use-execution';
import { useSessionPr } from '@/hooks/use-execution-actions';
import { useCancelResultReview, useRequestResultReview } from '@/hooks/use-results';
import { clientIsHost } from '@/lib/api/fs';
import type { AiReviewDetail } from '@/lib/api/results';
import type { WorkResultLink, WorkResultRecord, WorkResultWalkthrough } from '@/db/types';
import { callFeedbackText, handoffOpenLinks, handoffReviewLabel, isLocalAddress, prNumberFromUrl, resultLinkUrl, resultReviewLabel, reviewReportExcerpt, sameUrl, splitHandoffFiles, stepFeedbackText } from './presentation';
import { clearResultRequestKey, resultRequestKey } from './request-key';
import { ResultPreview } from './result-artifacts';
import { ReviewerAttention } from './result-ai-review';

/**
 * The parts of a handoff, in the order a person uses them: open it, see it,
 * know the calls the agent made for them, make the checks only they can make,
 * then say what happens next. What the agent verified folds behind one button.
 * Every part renders only when the handoff has it, and every action is a
 * button that looks like one (handoff-card.css), never a hover-only control.
 */

/** Whether this page runs on the computer the work runs on, where a local address opens. Read after mount. */
function useOnHost(): boolean {
  return useSyncExternalStore(() => () => {}, clientIsHost, () => false);
}

/** PR state for the exact commit this handoff saved, or null when the PR has moved on or there is none. */
function useBoundPr(result: WorkResultRecord) {
  const query = useSessionPr(result.codeRevision ? result.sourceChatSessionId : null);
  const pr = query.data?.pr;
  const revision = result.codeRevision;
  if (!pr?.url || !pr.headSha || !revision?.commitSha || revision.workingTreeState !== 'clean'
    || pr.headSha.toLowerCase() !== revision.commitSha.toLowerCase()) return null;
  const checks = pr.checks;
  const state: keyof typeof CHECK_WORDS | null = !checks ? null : checks.state === 'passing' ? 'passing' : checks.state === 'failing' ? 'failing' : 'pending';
  return { url: pr.url, state, checks };
}

const CHECK_WORDS = { passing: 'checks passed', failing: 'checks failing', pending: 'checks running' } as const;

/**
 * Where to open the work, then what it refers to. A local address shows only
 * on the computer running it. The chat's PR shows with its live checks, and is
 * added when the agent didn't link it, since Ri already knows it.
 */
export function HandoffLinks({ result }: { result: WorkResultRecord }) {
  const onHost = useOnHost();
  const pr = useBoundPr(result);
  const { open, localOnly } = handoffOpenLinks(result.walkthrough?.tryIt ?? [], onHost);
  const changes = result.walkthrough?.changes ?? [];
  const targets = changes.map(change => ({
    change, url: change.number ? 'https://github.com/' + change.repo + '/pull/' + change.number : attachmentUrl(change.fileName),
  }));
  const references = result.links.filter(link => link.kind !== 'url' || !targets.some(t => sameUrl(t.url, link.url)));
  if (pr && !references.some((link) => link.kind === 'url' && sameUrl(link.url, pr.url))) {
    const number = prNumberFromUrl(pr.url);
    references.unshift({ kind: 'url', label: number ? `PR #${number}` : 'Pull request', url: pr.url });
  }
  if (!targets.length && !open.length && !references.length && !localOnly) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2" aria-label="Links" data-handoff="links">
      {targets.map(({ change, url }) => (
        <Button asChild data-handoff="action" key={url} size="sm">
          <a href={url} {...changeAttributes(change)} target="_blank" rel="noopener noreferrer">
            {change.number && <GitPullRequest />}
            <span className="min-w-0 truncate">{change.number ? change.repo + ' #' + change.number : 'Local · ' + change.branch}</span>
            <code>{change.headSha.slice(0, 8)}</code>
          </a>
        </Button>
      ))}
      {(open.length > 0 || localOnly) && (
        <div className="flex flex-wrap gap-2">
          {open.map((link, index) => <HandoffLink key={`o${index}`} resultId={result.id} link={link} open />)}
          {localOnly && !open.length && <span className="text-xs text-muted-foreground">Opens on the computer running it</span>}
        </div>
      )}
      {references.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {references.map((link, index) => {
            const state = pr && link.kind === 'url' && sameUrl(link.url, pr.url) ? pr.state : null;
            return <HandoffLink key={`r${index}`} resultId={result.id} link={link} checks={state} />;
          })}
        </div>
      )}
    </div>
  );
}

function HandoffLink({ resultId, link, open, checks }: { resultId: string; link: WorkResultLink; open?: boolean; checks?: keyof typeof CHECK_WORDS | null }) {
  if (link.kind === 'preview') return <ResultPreview resultId={resultId} targetId={link.previewTargetId} label={link.label} />;
  const url = resultLinkUrl(link.url);
  if (!url) return <span className="text-xs text-muted-foreground">{link.label}: unavailable link</span>;
  const local = isLocalAddress(url);
  const icon = open ? (local ? <Monitor /> : <Globe />) : checks !== undefined && /\/pull\/\d+/.test(url) ? <GitPullRequest /> : null;
  return (
    <Button asChild data-handoff="action" size={open ? 'md' : 'sm'}>
      <a href={url} target="_blank" rel="noopener noreferrer">
        {icon}
        <span className="min-w-0 wrap-anywhere">{link.label}</span>
        {checks && <span data-handoff="checks" data-state={checks}>· {CHECK_WORDS[checks]}</span>}
        {!open && <ExternalLink data-handoff="external" />}
      </a>
    </Button>
  );
}

/** Pictures and PDFs as thumbnails that open and page through, other files as chips. */
export function HandoffFiles({ result }: { result: WorkResultRecord }) {
  const files = (result.attachments ?? []).filter(file => !result.walkthrough?.changes?.some(c => c.fileName === file.fileName));
  const { pictures, others } = splitHandoffFiles(files);
  if (!pictures.length && !others.length) return null;
  return (
    <div className="space-y-2">
      {pictures.length > 0 && <MessageFileStrip files={pictures}>{null}</MessageFileStrip>}
      {others.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Files">
          {others.map((file) => <MessageFileChip key={file.fileName} variant="block" attachment={file} />)}
        </div>
      )}
    </div>
  );
}

/** Add text to the composer of the chat `el` sits in (the one ⌘I goes to otherwise), focused for the person to finish. */
function insertIntoChatComposer(el: Element | null, text: string) {
  const host = el?.closest(`[${PREVIEW_HOST_ATTRIBUTE}]`);
  const composer = (host ? composerWithin(host) : null) ?? composerTarget();
  composer?.insert(text);
}

function Panel({ label, icon, note, children }: { label: string; icon: ReactNode; note?: string; children: ReactNode }) {
  return (
    <section aria-label={label} data-handoff="panel">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground [&_svg]:size-3.5">{icon}{label}</h3>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

/** The choices the agent made without asking. Each can start a reply about it. */
export function HandoffCalls({ calls, canReply }: { calls: NonNullable<WorkResultWalkthrough['calls']>; canReply: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  if (!calls.length) return null;
  return (
    <Panel label="Calls the agent made" icon={<Signpost />} note="Choices it made without asking.">
      <ul ref={list} data-handoff="rows">
        {calls.map((call, index) => (
          <li key={index} className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-[13px] leading-snug text-foreground">{call.call}</p>
              {call.why && <p className="text-xs leading-snug text-muted-foreground">{call.why}</p>}
            </div>
            {canReply && (
              <Tip label="Starts a reply about this choice">
                <Button data-handoff="action" size="xs" onClick={() => insertIntoChatComposer(list.current, callFeedbackText(call.call))}>Change this</Button>
              </Tip>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The checks only the person can make, numbered, each with what they should see. */
export function HandoffSteps({ steps, canReply }: { steps: NonNullable<WorkResultWalkthrough['steps']>; canReply: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  if (!steps.length) return null;
  return (
    <Panel label="Check it yourself" icon={<User />}>
      <ol ref={list} data-handoff="rows">
        {steps.map((step, index) => (
          <li key={index} className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
            <span data-handoff="step-number" aria-hidden>{index + 1}</span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-[13px] leading-snug text-foreground">{step.step}</p>
              {step.expect && <p className="text-xs leading-snug text-muted-foreground">You should see: {step.expect}</p>}
            </div>
            {canReply && (
              <Tip label="Starts a reply saying what you saw instead">
                <Button data-handoff="action" size="xs" onClick={() => insertIntoChatComposer(list.current, stepFeedbackText(index, step.step))}>Didn&apos;t work</Button>
              </Tip>
            )}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** One line for the agent's own work, with everything behind it a button press away. */
export function HandoffVerified({ result, children }: { result: WorkResultRecord; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const checked = result.walkthrough?.checked ?? [];
  const summary = checked.length === 1 ? 'The agent checked one thing' : checked.length > 1 ? `The agent checked ${checked.length} things` : 'What the agent did';
  return (
    <div>
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {checked.length > 0 && <Check size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />}
        <span className="min-w-0 flex-1">{summary}</span>
        <Button data-handoff="action" size="xs" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide details' : 'Show details'}{open ? <ChevronUp /> : <ChevronDown />}
        </Button>
      </div>
      {open && <div className="mt-3 space-y-3" data-handoff="details">{children}</div>}
    </div>
  );
}

/** What the agent verified and couldn't, as plain lists: nothing here reads as a to-do. */
export function HandoffAgentChecks({ result }: { result: WorkResultRecord }) {
  const checked = result.walkthrough?.checked ?? [];
  const notChecked = result.walkthrough?.notChecked ?? [];
  if (!checked.length && !notChecked.length) return null;
  return (
    <>
      {checked.length > 0 && (
        <DetailBlock label="What the agent checked">
          <ul className="space-y-1">{checked.map((line, index) => <li key={index} className="flex items-start gap-2"><Check size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" /><span>{line}</span></li>)}</ul>
        </DetailBlock>
      )}
      {notChecked.length > 0 && (
        <DetailBlock label="What it couldn't test">
          <ul className="list-disc space-y-1 pl-4">{notChecked.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </DetailBlock>
      )}
    </>
  );
}

export function DetailBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-handoff="detail-block" className="text-[13px] leading-snug text-muted-foreground">
      <p className="mb-1.5 text-xs font-semibold text-foreground">{label}</p>
      {children}
    </div>
  );
}

/** Ask another agent to look at the work, and show how that review is going or what it found.
 * Keep a nonzero flex basis so the next step wraps before it squeezes the review into a column. */
export function HandoffReview({ result, reviews, canRequest, canAsk, showStatus = true }: { result: WorkResultRecord; reviews: AiReviewDetail[]; canRequest: boolean; canAsk: boolean; showStatus?: boolean }) {
  const request = useRequestResultReview(result.id);
  const cancel = useCancelResultReview(result.id);
  const row = useRef<HTMLDivElement>(null);
  const newest = reviews[0];
  const active = !!newest && (newest.status === 'queued' || newest.status === 'running');
  // Its own page lists every review in full, so the card there keeps only the button.
  const latest = showStatus ? newest : undefined;
  const rerun = reviews.some((review) => !!review.report);
  const start = async () => {
    const intent = { resultId: result.id, rerun };
    try {
      await request.mutateAsync({ requestId: resultRequestKey('ai-review', intent), rerun });
      clearResultRequestKey('ai-review', intent);
    } catch { /* The hook shows the error and keeps the retry identity. */ }
  };
  const excerpt = latest?.report ? reviewReportExcerpt(latest.report.body) : '';
  return (
    <div ref={row} className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
      {latest && (
        <span className="flex min-w-0 max-w-full items-start gap-1.5">
          {active ? <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin" /> : latest.report ? <Check size={13} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : null}
          <span className="min-w-0 wrap-anywhere">{resultReviewLabel(latest, result, false)}{excerpt ? `: ${excerpt}` : ''}</span>
        </span>
      )}
      {latest?.report && <Button asChild data-handoff="action" size="xs"><HomeLink href={`/results/${latest.report.id}`}>Open its review</HomeLink></Button>}
      {latest?.report && canAsk && <Button data-handoff="action" size="xs" onClick={() => insertIntoChatComposer(row.current, 'Address the findings in the review of your handoff. ')}>Ask to address it</Button>}
      {active && latest && <Button data-handoff="action" size="xs" disabled={cancel.isPending} onClick={() => cancel.mutate(latest.id)}><Square size={10} />Cancel</Button>}
      {!active && canRequest && (
        <Tip label="A separate agent that didn't do this work reads it against your request, read-only, and reports what it finds">
          <Button data-handoff="action" size="md" disabled={request.isPending} onClick={() => void start()}>
            {request.isPending ? <Loader2 className="animate-spin" /> : <ScanSearch />}
            {rerun ? 'Review it again' : handoffReviewLabel(result)}
          </Button>
        </Tip>
      )}
      {active && latest?.reviewerSessionId && <div className="basis-full"><ReviewerAttention sessionId={latest.reviewerSessionId} /></div>}
    </div>
  );
}

/** The agent's next step as the card's main button. Pressing it sends the agent's prepared reply as the person's. */
export function HandoffNextStep({ sessionId, nextStep }: { sessionId: string; nextStep: NonNullable<WorkResultWalkthrough['nextStep']> }) {
  const send = useSendMessage(sessionId);
  return (
    <Tip label={`Sends "${nextStep.message}"`}>
      <Button data-handoff="next-step" onClick={() => send.mutate(nextStep.message)} disabled={send.isPending} variant="primary" size="md" className="ml-auto">
        {send.isPending ? <Loader2 className="animate-spin" /> : <ArrowRight />}<span className="min-w-0 wrap-anywhere">{nextStep.label}</span>
      </Button>
    </Tip>
  );
}

/** A choice for the person: each option a large button that sends its reply, the agent's pick marked. */
export function HandoffDecision({ sessionId, decision, actionable, children }: { sessionId: string | null; decision: NonNullable<WorkResultWalkthrough['decision']>; actionable: boolean; children?: ReactNode }) {
  const send = useSendMessage(sessionId ?? '');
  const [sent, setSent] = useState<string | null>(null);
  const live = actionable && !!sessionId;
  return (
    <section aria-label="Your decision" data-handoff="decision">
      <p className="text-[11px] font-semibold uppercase tracking-wide" data-handoff="decision-label">Your decision</p>
      <p className="mt-1 text-sm font-semibold leading-snug text-foreground">{decision.question}</p>
      <div className="mt-2.5 flex flex-col gap-2">
        {decision.options.map((option) => (
          <ChoiceRow key={option.label} data-handoff="option" density="comfortable"
            disabled={!live || send.isPending}
            aria-pressed={sent === option.label}
            onClick={() => { setSent(option.label); send.mutate(option.message); }}
            title={<span className="flex flex-wrap items-center gap-2">{option.label}{option.recommended && <StatusBadge tone="success">Recommended</StatusBadge>}</span>}
            description={option.detail}
            trailing={live ? (send.isPending && sent === option.label ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <ArrowRight className="size-4 shrink-0" />) : null} />
        ))}
      </div>
      {live && <p className="mt-2 text-xs text-muted-foreground">Something else? Reply below.</p>}
      {children}
    </section>
  );
}
