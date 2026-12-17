'use client';

import { useState, type RefObject } from 'react';
import { GitBranch, GitPullRequest, MoreHorizontal, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/system/button';
import { IconButton } from '@/components/system/icon-button';
import { ButtonGroup } from '@/components/system/button-group';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/system/popover';
import { Tip } from '@/components/ui/tip';
import type { ChatInputEditorHandle } from '@/components/chat/editor/chat-input-editor';
import { PrStateIcon } from '@/components/chat/editor/github-refs/state-icons';
import type { PrMentionItem } from '@/components/chat/editor/github-refs/types';
import { useElementWidth } from '@/hooks/use-element-width';
import type { RouterOutputs } from '@/lib/trpc/router';
import { extractPullRequestUrl } from '@/lib/executions/pr-link';
import { changeAttributes } from '@/lib/client/pull-navigation';
import { attachmentUrl } from '@/lib/attachments/view';
import { cn } from '@/lib/utils';

type Props = {
  changes: RouterOutputs['codeReview']['attached'] | undefined; linked?: string; mentions: PrMentionItem[]; touch: boolean; disabled?: boolean;
  editor: RefObject<ChatInputEditorHandle | null>;
};

export function AttachedChanges({ changes: data, linked, mentions, touch, editor, disabled }: Props) {
  const [measure, width] = useElementWidth<HTMLDivElement>();
  const [menu, setMenu] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const rows = [...data ?? []];
  const ref = extractPullRequestUrl(linked);
  if (ref && !rows.some(r => r.repo === ref.repo.toLowerCase() && r.number === ref.number)) {
    rows.push({ repo: ref.repo.toLowerCase(), number: ref.number, snapshot: null });
  }
  const items = rows.map(({ repo, number, snapshot }) => {
    const url = number ? 'https://github.com/' + repo + '/pull/' + number : attachmentUrl(snapshot!.fileName);
    const mention = mentions.find(p => p.url.toLowerCase() === url);
    const duplicate = number && rows.some(row => row.number === number && row.repo !== repo);
    const label = number ? (duplicate ? repo.split('/')[1] : '') + '#' + number : 'Local';
    const title = mention?.title || snapshot?.branch || repo;
    const name = repo + (number ? ' #' + number : ' · ' + title);
    return { url, snapshot, label, name, title, mention };
  }).filter(item => !hidden.includes(item.url));
  if (!items.length) return null;
  const wideLabels = items.slice(0, 2).some(item => item.label.length > 7);
  const visible = items.slice(0, (width ?? 0) >= (wideLabels ? 465 : 305) ? 2 : 1);
  const overflow = items.length - visible.length;
  const short = (width ?? 0) < (visible.length === 2 ? 460 : 310);
  const size = touch ? 'touch' : 'xs';
  const render = (item: typeof items[number], expanded: boolean) => {
    const { url, label, mention, name, snapshot, title } = item;
    const insert = () => {
      setMenu(false);
      if (mention) editor.current?.insertChange(mention);
      else if (snapshot && !snapshot.number) {
        editor.current?.insertChange(snapshot.repo + ' ' + snapshot.branch + ' ' + snapshot.baseSha + '...' + snapshot.headSha);
      } else editor.current?.insertChange(url);
    };
    return <ButtonGroup variant="toolbar" key={url} className={cn('min-w-0 items-center', expanded && 'w-full')}>
      <Tip label={name + (mention ? ' · ' + title : '')}>
        <Button asChild size={expanded && !touch ? 'md' : size} variant={expanded ? 'ghost' : 'secondary'}
          className={cn('min-w-0 shrink', expanded && 'flex-1 justify-start')}>
          <a href={url} onClick={() => setMenu(false)} {...snapshot && changeAttributes(snapshot)} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + name}>
            {mention ? <PrStateIcon {...mention} /> : snapshot && !snapshot.number ? <GitBranch /> : <GitPullRequest />}
            <span className="max-w-32 shrink-0 truncate">{label}</span>
            {(expanded || !short) && <span className="min-w-0 truncate">{title}</span>}
          </a>
        </Button>
      </Tip>
      <IconButton variant="ghost" size={size} disabled={disabled} label={'Insert ' + name + ' in message'} onClick={insert}><Plus /></IconButton>
      {expanded && <IconButton size={size} label={'Hide ' + name} onClick={() => {
        setHidden(old => [...old, url]);
        toast('Hidden until you reopen the chat', { action: { label: 'Undo', onClick: () => setHidden(old => old.filter(id => id !== url)) } });
      }}><X /></IconButton>}
    </ButtonGroup>;
  };
  return <div ref={measure} data-chat-links="" role="group" aria-label="Attached changes" className="flex min-w-0 items-center gap-1.5 px-2.5 pt-2">
    {visible.map(item => render(item, false))}
    <Popover open={menu} onOpenChange={setMenu}>
      <PopoverTrigger asChild>
        <Tip label="All attached changes">
          <Button aria-label="All attached changes" size={touch ? 'touch' : 'sm'} variant="ghost">
            {overflow ? '+' + overflow : <MoreHorizontal />}
          </Button>
        </Tip>
      </PopoverTrigger>
      <PopoverContent data-chat-links="" padding="xs" side="top" align="end" collisionPadding={12} sideOffset={8}
        className="max-h-[60vh] w-[360px] max-w-[calc(100vw-1.5rem)] overflow-y-auto"
        onCloseAutoFocus={e => e.preventDefault()}>
        <h3 className="px-2.5 py-2 text-xs font-medium text-muted-foreground">Attached to this chat</h3>
        {items.map(item => render(item, true))}
      </PopoverContent>
    </Popover>
  </div>;
}
