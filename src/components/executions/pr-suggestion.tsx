'use client';

import { useState } from 'react';
import { ArrowUpRight, GitPullRequest } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/system/popover';
import { StatusShelfPill } from '@/components/chat-ui/mobile-status-shelf';
import type { SuggestedPr } from '@/hooks/use-pr-suggestions';
import { extractPullRequestUrl } from '@/lib/executions/pr-link';

interface PrSuggestionProps {
  prs: SuggestedPr[];
  onLink: (pr: SuggestedPr) => void;
  onDismiss: (pr: SuggestedPr) => void;
  pending: boolean;
  error: string | null;
}

/**
 * PRs a chat mentions that it could link. A quiet, opt-in association:
 * discovering a reference never changes the chat. The rows sit in the chat's
 * ⋯ menu above Link PR, and on the phone behind a status pill.
 */
export function PrSuggestionRows({ prs, onLink, onDismiss, pending, error }: PrSuggestionProps) {
  if (prs.length === 0) return null;
  return (
    <div className="space-y-2" role="group" aria-label="PRs mentioned in this chat">
      {prs.map(pr => (
        <div key={pr.number} className="space-y-1.5">
          <a href={pr.url} target="_blank" rel="noreferrer" className="group block text-sm hover:underline underline-offset-2">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              {extractPullRequestUrl(pr.url)?.repo} #{pr.number}<ArrowUpRight size={11} />
            </span>
            <span className="break-words">{pr.title}</span>
          </a>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => onDismiss(pr)} aria-label={`Dismiss PR #${pr.number}`}>Dismiss</Button>
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => onLink(pr)}>Link PR #{pr.number}</Button>
          </div>
        </div>
      ))}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** The phone's pill for the same suggestions, in the row above the message box. */
export function PrSuggestion(props: PrSuggestionProps) {
  const [open, setOpen] = useState(false);
  const { prs } = props;
  if (prs.length === 0) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <StatusShelfPill>
          <GitPullRequest size={12} aria-hidden />
          <span>{prs.length === 1 ? `Link PR #${prs[0].number}` : 'Link a PR'}</span>
        </StatusShelfPill>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80 max-w-[calc(100vw-1.5rem)] space-y-3" aria-label="Link a mentioned PR">
        <p className="text-xs text-muted-foreground">Mentioned in this chat. Link a PR to keep it in the top bar.</p>
        <PrSuggestionRows {...props} />
      </PopoverContent>
    </Popover>
  );
}
