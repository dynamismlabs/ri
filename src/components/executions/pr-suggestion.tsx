'use client';

import { useState } from 'react';
import { ArrowUpRight, GitPullRequest } from 'lucide-react';
import { Button } from '@/components/system/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/system/popover';
import type { SuggestedPr } from '@/hooks/use-pr-suggestions';
import { extractPullRequestUrl } from '@/lib/executions/pr-link';

interface PrSuggestionProps {
  prs: SuggestedPr[];
  onLink: (pr: SuggestedPr) => void;
  onDismiss: (pr: SuggestedPr) => void;
  pending: boolean;
  error: string | null;
}

/** A quiet, opt-in association. Discovering a reference never changes the chat. */
export function PrSuggestion({ prs, onLink, onDismiss, pending, error }: PrSuggestionProps) {
  const [open, setOpen] = useState(false);
  if (prs.length === 0) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="flex-shrink-0">
          <GitPullRequest size={12} />
          {prs.length === 1 ? `Link PR #${prs[0].number}?` : 'Link a PR?'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] space-y-3" aria-label="Link a mentioned PR">
        <p className="text-xs text-muted-foreground">Mentioned in this chat. Link a PR to keep it in the top bar.</p>
        {prs.map(pr => (
          <div key={pr.number} className="space-y-2">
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
      </PopoverContent>
    </Popover>
  );
}
