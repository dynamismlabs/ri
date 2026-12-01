'use client';

import { useRef, type ReactNode } from 'react';
import { ArrowRight, Check, CircleDashed, ExternalLink, GitPullRequest, Loader2, Square } from 'lucide-react';
import { HomeLink } from '@/components/home/home-link';
import { Button } from '@/components/system/button';
import { Tip } from '@/components/ui/tip';
import { MessageFileChip } from '@/components/chat-ui/artifacts/message-file-chip';
import { MessageFileStrip } from '@/components/chat-ui/artifacts/message-file-strip';
import { PREVIEW_HOST_ATTRIBUTE } from '@/components/chat-ui/artifacts/artifact-preview-store';
import { composerTarget, composerWithin } from '@/components/chat/editor/composer-focus';
import { useSendMessage } from '@/hooks/use-execution';
import { useSessionPr } from '@/hooks/use-execution-actions';
import { useCancelResultReview } from '@/hooks/use-results';
import type { AiReviewDetail } from '@/lib/api/results';
import type { WorkResultLink, WorkResultRecord, WorkResultWalkthrough } from '@/db/types';
import { isLocalAddress, resultLinkUrl, resultReviewLabel, reviewReportExcerpt, splitHandoffFiles, stepFeedbackText } from './presentation';
import { ResultPreview } from './result-artifacts';
import { ReviewerAttention } from './result-ai-review';

/**
 * The parts of a handoff that make checking it quick, in the order a person
 * checks: use it, see it, check it, know what the agent already checked, then
 * say go. Each part renders only when the handoff has it.
 */

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="space-y-1.5">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      {children}
    </section>
  );
}

/** Where the person can use the work: links they press first, then the screenshots. */
export function HandoffTryIt({ result }: { result: WorkResultRecord }) {
  const tryIt = result.walkthrough?.tryIt ?? [];
  const { pictures, others } = splitHandoffFiles(result.attachments ?? []);
  if (!tryIt.length && !pictures.length && !others.length && !result.links.length) return null;
  const links = [...tryIt.map((link) => ({ link, primary: true })), ...result.links.map((link) => ({ link, primary: false }))];
  return (
    <div className="space-y-2.5">
      {links.length > 0 && (
        <div className="flex flex-wrap items-start gap-2" aria-label="Links">
          {links.map(({ link, primary }, index) => <HandoffLink key={`${index}-${link.label}`} resultId={result.id} link={link} primary={primary} />)}
        </div>
      )}
      {pictures.length > 0 && <MessageFileStrip files={pictures}>{null}</MessageFileStrip>}
      {others.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Files">
          {others.map((file) => <MessageFileChip key={file.fileName} variant="block" attachment={file} />)}
        </div>
      )}
    </div>
  );
}

function HandoffLink({ resultId, link, primary }: { resultId: string; link: WorkResultLink; primary: boolean }) {
  if (link.kind === 'preview') return <ResultPreview resultId={resultId} targetId={link.previewTargetId} label={link.label} />;
  const url = resultLinkUrl(link.url);
  if (!url) return <span className="text-xs text-muted-foreground">{link.label}: unavailable link</span>;
  const button = (
    <Button asChild variant={primary ? 'secondary' : 'ghost'} size="xs" className="inline-flex items-center gap-1.5">
      <a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={12} />{link.label}</a>
    </Button>
  );
  // A local address opens only where the app runs. Say so, since the label can't.
  return isLocalAddress(url) ? <Tip label="Opens on the computer running it">{button}</Tip> : button;
}

/** Add text to the composer of the chat `el` sits in (the one ⌘I goes to otherwise), focused for the person to finish. */
function insertIntoChatComposer(el: Element | null, text: string) {
  const host = el?.closest(`[${PREVIEW_HOST_ATTRIBUTE}]`);
  const composer = (host ? composerWithin(host) : null) ?? composerTarget();
  composer?.insert(text);
}

/** How to check it: a numbered list, each with what the person should see. */
export function HandoffSteps({ steps, canReport }: { steps: NonNullable<WorkResultWalkthrough['steps']>; canReport: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  if (!steps.length) return null;
  const report = (index: number) => insertIntoChatComposer(list.current, stepFeedbackText(index, steps[index].step));
  return (
    <Section label="How to check">
      <ol ref={list} className="space-y-1.5">
        {steps.map((step, index) => (
          <li key={index} className="group flex items-start gap-2 text-[13px] leading-snug">
            <span className="mt-px w-4 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}.</span>
            <div className="min-w-0 flex-1">
              <p>{step.step}</p>
              {step.expect && <p className="text-xs text-muted-foreground">You should see: {step.expect}</p>}
            </div>
            {canReport && (
              <Tip label="Tell the chat what you saw instead">
                <Button onClick={() => report(index)} variant="ghost" size="xs" reveal className="shrink-0">
                  Didn&apos;t work
                </Button>
              </Tip>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** What the agent verified, what it couldn't, and any AI review and live checks. */
export function HandoffChecked({ result, aiReviews, compact, canAsk }: { result: WorkResultRecord; aiReviews: AiReviewDetail[]; compact: boolean; canAsk: boolean }) {
  const checked = result.walkthrough?.checked ?? [];
  const notChecked = result.walkthrough?.notChecked ?? [];
  const reviews = compact ? aiReviews : [];
  const rows = (
    <>
      {checked.map((line, index) => <Row key={`c${index}`} icon={<Check size={13} className="text-emerald-600 dark:text-emerald-400" />}>{line}</Row>)}
      {reviews.map((review) => <ReviewRow key={review.id} review={review} result={result} canAsk={canAsk} />)}
      {compact && <ChecksRow result={result} />}
      {notChecked.map((line, index) => <Row key={`n${index}`} icon={<CircleDashed size={13} className="text-muted-foreground" />} muted>Not checked: {line}</Row>)}
    </>
  );
  // Live checks alone hide themselves until they're known, so they get no label of their own.
  if (!checked.length && !notChecked.length && !reviews.length) return compact ? <ul>{rows}</ul> : null;
  return <Section label="Checked"><ul className="space-y-1">{rows}</ul></Section>;
}

function Row({ icon, muted, children }: { icon: ReactNode; muted?: boolean; children: ReactNode }) {
  return <li className={`flex items-start gap-2 text-[13px] leading-snug ${muted ? 'text-muted-foreground' : ''}`}><span className="mt-0.5 shrink-0">{icon}</span><span className="min-w-0">{children}</span></li>;
}

/** One line per AI review, its report a click away. A running one keeps its questions and Cancel here. */
function ReviewRow({ review, result, canAsk }: { review: AiReviewDetail; result: WorkResultRecord; canAsk: boolean }) {
  const cancel = useCancelResultReview(result.id);
  const active = review.status === 'queued' || review.status === 'running';
  const excerpt = review.report ? reviewReportExcerpt(review.report.body) : '';
  const icon = active ? <Loader2 size={13} className="animate-spin" /> : review.report ? <Check size={13} className="text-emerald-600 dark:text-emerald-400" /> : <CircleDashed size={13} className="text-muted-foreground" />;
  const row = useRef<HTMLSpanElement>(null);
  const askToAddress = () => insertIntoChatComposer(row.current, 'Address the findings in the AI review of your handoff. ');
  return (
    <>
      <Row icon={icon} muted={!review.report && !active}>
        <span ref={row} />
        {resultReviewLabel(review, result, false)}{excerpt ? `: ${excerpt}` : ''}
        {review.report && <> <HomeLink href={`/results/${review.report.id}`} className="text-primary hover:underline">Open review</HomeLink></>}
        {review.report && canAsk && <> · <Button type="button" onClick={askToAddress} variant="link" size="xs">Ask to address it</Button></>}
        {active && <Button disabled={cancel.isPending} onClick={() => cancel.mutate(review.id)} variant="ghost" size="xs" className="ml-1 inline-flex items-center gap-1"><Square size={10} />Cancel</Button>}
      </Row>
      {active && review.reviewerSessionId && <li><ReviewerAttention sessionId={review.reviewerSessionId} /></li>}
    </>
  );
}

/** Live PR checks, only when they're for the exact commit this handoff saved. */
function ChecksRow({ result }: { result: WorkResultRecord }) {
  const query = useSessionPr(result.codeRevision ? result.sourceChatSessionId : null);
  const pr = query.data?.pr;
  const revision = result.codeRevision;
  if (!pr?.checks || !pr.headSha || !revision?.commitSha || revision.workingTreeState !== 'clean'
    || pr.headSha.toLowerCase() !== revision.commitSha.toLowerCase()) return null;
  const { checks } = pr;
  const state = checks.state === 'passing' ? 'passing' : checks.state === 'failing' ? 'failing' : 'pending';
  const url = resultLinkUrl(pr.url);
  return (
    <Row icon={<GitPullRequest size={13} className={state === 'failing' ? 'text-destructive' : 'text-muted-foreground'} />} muted={state !== 'failing'}>
      GitHub checks {state} on this commit: {checks.passed} passed, {checks.failed} failed, {checks.pending} pending.
      {url && <> <a href={`${url}/checks`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Open checks</a></>}
    </Row>
  );
}

/** The agent's next step as one button. Pressing it sends the agent's prepared reply into the chat as the person's. */
export function HandoffNextStep({ sessionId, nextStep }: { sessionId: string; nextStep: NonNullable<WorkResultWalkthrough['nextStep']> }) {
  const send = useSendMessage(sessionId);
  return (
    <Tip label={`Sends "${nextStep.message}"`}>
      <Button onClick={() => send.mutate(nextStep.message)} disabled={send.isPending} variant="secondary" size="sm" className="inline-flex items-center gap-1.5">
        {send.isPending ? <Loader2 className="animate-spin" /> : <ArrowRight size={13} />}{nextStep.label}
      </Button>
    </Tip>
  );
}
