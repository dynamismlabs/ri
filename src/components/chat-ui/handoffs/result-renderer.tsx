'use client';
import { Card } from '@/components/system/card';
import { Callout } from '@/components/system/callout';
import { IconButton } from '@/components/system/icon-button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/system/menu';
import { useSavedWorkAuthor } from '@/components/chat-ui/member-attribution';
import { HomeLink as Link } from '@/components/home/home-link';
import { ChevronRight, History, Loader2, MoreHorizontal } from 'lucide-react';
import { MessageFileChip } from '@/components/chat-ui/artifacts/message-file-chip';
import type { WorkResultRecord, WorkResultDecisionRecord } from '@/db/types';
import { Button } from '@/components/system/button';
import { useRequestResultReview, useResult, useResultCapabilities, useRetryResultFeedback } from '@/hooks/use-results';
import { apiErrorText } from '@/lib/api/client';
import type { WorkResultDetailResponse } from '@/lib/api/results';
import type { HandoffPlacement } from '@/components/chat-ui/activity/transcript-grouping';
import { dispositionLabel, orderedNewest } from './presentation';
import { ResultAiReview } from './result-ai-review';
import { clearResultRequestKey, resultRequestKey } from './request-key';
import { ResultBody } from './result-body';
import { useSessionStream } from '@/hooks/use-session-stream';
import { ResultGithubChecks } from './result-github-checks';
import { HandoffChecked, HandoffNextStep, HandoffSteps, HandoffTryIt } from './handoff-card';

/**
 * A saved handoff. In a chat (`placement` set) it is the turn's answer: it
 * sits under the final message, so it renders nothing until it can render
 * whole (no loading box that grows), leaves the summary to that message, and
 * folds to a line once a later handoff replaces it. `exact` is its own page.
 */
export function ResultRenderer({ resultId, exact = false, placement, sessionId }: { resultId: string; exact?: boolean; placement?: HandoffPlacement; sessionId?: string }) {
  const query = useResult(resultId);
  if (query.isLoading) return exact ? <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin" />Loading handoff...</div> : null;
  if (query.error || !query.data) return <div className="space-y-2 rounded-lg border p-4 text-xs"><p role="alert">{query.error ? apiErrorText(query.error) : 'This handoff is unavailable.'}</p><Button
    onClick={() => void query.refetch()}
    variant="secondary"
    size="xs"
  >Retry loading</Button><Link href={`/results/${resultId}`} className="ml-2 text-primary hover:underline">Open the handoff</Link></div>;
  return <SavedResult key={query.data.result.id} detail={query.data} exact={exact} placement={placement} sessionId={sessionId} />;
}

function SavedResult({ detail, exact, placement, sessionId }: { detail: WorkResultDetailResponse; exact: boolean; placement?: HandoffPlacement; sessionId?: string }) {
  const { result } = detail;
  useSessionStream(exact ? result.sourceChatSessionId : null);
  const { data: capabilities } = useResultCapabilities();
  const aiEnabled = capabilities?.handoffsEnabled === true && capabilities?.aiReviewEnabled === true;
  const inChat = !!placement;
  const aiReviews = orderedNewest(detail.aiReviews);
  const reportTargetId = detail.reviewTargetId;
  const primary = !reportTargetId;
  const walkthrough = result.walkthrough ?? {};
  const chatId = sessionId ?? result.sourceChatSessionId;
  const actionable = inChat && !!placement?.actionable && !!chatId;

  if (inChat && (placement?.replaced || detail.successorId)) return <ReplacedHandoff result={result} />;

  // In a chat, the turn's final message already says what the body says.
  const summarized = inChat && !!placement?.summarized;
  const hasDetails = summarized || !!walkthrough.details?.trim();
  const activeReview = aiReviews.some((review) => review.status === 'queued' || review.status === 'running');

  return (
    <Card as="article" padding={exact ? 'none' : 'lg'} surface={exact ? 'plain' : 'raised'} className={exact ? 'space-y-5' : 'space-y-4'} aria-label={reportTargetId ? 'AI review' : 'Handoff'}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {(reportTargetId || !result.title) && <p className="text-[11px] font-medium text-muted-foreground">{reportTargetId ? 'AI review' : 'Handoff'}</p>}
          {result.title && <h2 className={exact ? 'text-base font-semibold leading-snug' : 'text-sm font-semibold leading-snug'}>{result.title}</h2>}
        </div>
        <HandoffMenu result={result} inChat={inChat} canReview={aiEnabled && primary && !activeReview} rerun={aiReviews.some((review) => !!review.report)} />
      </div>
      {reportTargetId && <Link href={`/results/${reportTargetId}`} className="block text-xs text-primary hover:underline">View the reviewed handoff</Link>}
      {exact && detail.successorId && <Callout as={Link} padding="md" density="row" tone="warning" href={`/results/${detail.successorId}`} className="block">Newer result available. Open the newer handoff.</Callout>}
      {!summarized && <ResultBody result={result} />}
      <HandoffTryIt result={result} />
      {walkthrough.steps && <HandoffSteps steps={walkthrough.steps} canReport={actionable} />}
      {primary && <HandoffChecked result={result} aiReviews={aiReviews} compact={!exact} canAsk={actionable} />}
      {result.attention && <Callout padding="md" tone="warning"><p className="mb-1 text-xs font-medium">Needs your attention</p><ResultBody result={{ body: result.attention, attachments: result.attachments }} /></Callout>}
      {primary && actionable && walkthrough.nextStep && <HandoffNextStep sessionId={chatId!} nextStep={walkthrough.nextStep} />}
      {exact && primary && <ResultGithubChecks result={result} />}
      {exact && primary && aiReviews.map((review) => <ResultAiReview key={review.id} review={review} result={result} hasSuccessor={!!detail.successorId} canFeedback={false} onFeedback={() => {}} />)}
      {exact && detail.reviews.length > 0 && <EarlierDecisions detail={detail} />}
      {(hasDetails || exact) && (
        <details className="group/details text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground"><ChevronRight size={12} className="transition-transform group-open/details:rotate-90" />Details</summary>
          <div className="mt-2 space-y-3">
            {summarized && <ResultBody result={result} />}
            {walkthrough.details?.trim() && <ResultBody result={{ body: walkthrough.details, attachments: result.attachments }} />}
            {exact && <Provenance result={result} />}
          </div>
        </details>
      )}
    </Card>
  );
}

/** A handoff a later one replaced: one line in the chat, its page a click away. */
function ReplacedHandoff({ result }: { result: WorkResultRecord }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <History size={12} className="shrink-0" />
      <span className="min-w-0 truncate">Earlier handoff: <Link href={`/results/${result.id}`} className="hover:text-foreground hover:underline">{result.title ?? 'Open it'}</Link>. A newer one replaced it.</span>
    </p>
  );
}

/** What stays out of the way: its own page, the chat it came from, and an independent AI review. */
function HandoffMenu({ result, inChat, canReview, rerun }: { result: WorkResultRecord; inChat: boolean; canReview: boolean; rerun: boolean }) {
  const review = useRequestResultReview(result.id);
  const requestReview = async () => {
    const intent = { resultId: result.id, rerun };
    try {
      await review.mutateAsync({ requestId: resultRequestKey('ai-review', intent), rerun });
      clearResultRequestKey('ai-review', intent);
    } catch { /* The hook shows the error and keeps the retry identity. */ }
  };
  const chat = !inChat && result.sourceChatSessionId;
  if (!inChat && !chat && !canReview) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton type="button" label="Handoff actions" tooltip={canReview ? 'Open its page or review it with AI' : 'Open its page'} variant="ghost" size="xs">
          {review.isPending ? <Loader2 size={14} className="animate-spin" /> : <MoreHorizontal size={14} />}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {inChat && <DropdownMenuItem asChild><Link href={`/results/${result.id}`}>Open handoff page</Link></DropdownMenuItem>}
        {chat && <DropdownMenuItem asChild><Link href={`/?session=${encodeURIComponent(chat)}`}>Open the chat</Link></DropdownMenuItem>}
        {canReview && <DropdownMenuItem onSelect={() => void requestReview()}>{rerun ? 'Review again with AI' : 'Review with AI'}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Provenance({ result }: { result: WorkResultRecord }) {
  const author = useSavedWorkAuthor();
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
      <dt>Saved</dt><dd>{new Date(result.createdAt).toLocaleString()} by {author(result)}</dd>
      <dt>Chat</dt><dd>{result.sourceChatSessionId ? <Link href={`/?session=${encodeURIComponent(result.sourceChatSessionId)}`} className="text-primary hover:underline">Open the chat</Link> : 'Unavailable or removed'}</dd>
      <dt>Commit</dt><dd className="break-all">{result.codeRevision?.commitSha ?? 'Unknown'}{result.codeRevision ? ` (${result.codeRevision.workingTreeState})` : ''}</dd>
      {result.supersedesId && <><dt>Replaces</dt><dd><Link href={`/results/${result.supersedesId}`} className="text-primary hover:underline">The earlier handoff</Link></dd></>}
    </dl>
  );
}

/** Decisions recorded before handoffs moved into the chat stay readable, with any feedback still in delivery. */
function EarlierDecisions({ detail }: { detail: WorkResultDetailResponse }) {
  const author = useSavedWorkAuthor();
  const reviews = orderedNewest(detail.reviews);
  return (
    <div className="space-y-2 border-t pt-3 text-xs">
      {reviews.map((review) => (
        <div key={review.id} className="space-y-1">
          <p className="font-medium">{dispositionLabel(review, author(review))}</p>
          <DecisionNote review={review} />
          {review.disposition === 'changes_requested' && <FeedbackDelivery resultId={detail.result.id} reviewId={review.id} />}
        </div>
      ))}
    </div>
  );
}

function DecisionNote({ review }: { review: WorkResultDecisionRecord }) {
  const galleryFiles = (review.attachments ?? []).filter((attachment) => !review.note?.includes(`[[file:${attachment.fileName}]]`));
  return <div className="space-y-2">
    {review.note && <div className="text-muted-foreground"><ResultBody result={{ body: review.note, attachments: review.attachments }} /></div>}
    {!!galleryFiles.length && <div className="flex flex-wrap gap-2" aria-label="Saved feedback files">{galleryFiles.map((attachment) => <MessageFileChip key={attachment.fileName} variant="block" attachment={attachment} />)}</div>}
  </div>;
}

function FeedbackDelivery({ resultId, reviewId }: { resultId: string; reviewId: string }) {
  const { data } = useResult(resultId);
  const retry = useRetryResultFeedback(resultId);
  const delivery = data?.feedbackDelivery?.[reviewId];
  return <div className="space-y-1 text-[11px] text-muted-foreground">
    <p>Feedback saved. {delivery ? `Delivery: ${delivery.status.replaceAll('_', ' ')}${delivery.statusReason ? ` (${delivery.statusReason.replaceAll('_', ' ')})` : ''}` : 'Delivery details are available in the chat.'}</p>
    {delivery && 'errorMessage' in delivery && !!delivery.errorMessage && <p className="whitespace-pre-wrap break-words text-destructive">{delivery.errorMessage}</p>}
    {delivery?.statusReason === 'delivery_uncertain' && <p>Ri cannot confirm whether this feedback reached the chat. Check the chat before sending it again.</p>}
    {delivery?.canRetry && <Button
      disabled={retry.isPending}
      onClick={() => retry.mutate(reviewId)}
      variant="secondary"
      size="xs"
    >{retry.isPending && <Loader2 className="animate-spin" />}Retry delivery</Button>}
  </div>;
}
