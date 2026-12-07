/**
 * The line above what's new in a chat since the person last read it
 * (`newMessagesAnchor`). In the color of the Unread mark, since it shows what
 * that mark counted.
 */
export function NewMessagesDivider() {
  return (
    <div role="separator" aria-label="New since you last read this chat" data-new-messages className="flex items-center gap-3 py-1 text-attention">
      <span aria-hidden className="h-px flex-1 bg-current opacity-40" />
      <span aria-hidden className="text-[11px] font-medium">New</span>
      <span aria-hidden className="h-px flex-1 bg-current opacity-40" />
    </div>
  );
}
