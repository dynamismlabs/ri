import { Fragment } from 'react';
import { cn } from '@/lib/utils';

/**
 * What an app operation would do, as the person reads it before allowing it: a flat input as name and
 * value rows, anything else as its JSON, and nothing when there is no input to show.
 */
export function OperationPreview({preview, className}: {preview: unknown; className?: string}) {
  if (preview == null) return null;
  if (typeof preview === 'object' && !Array.isArray(preview)) {
    const rows = Object.entries(preview as Record<string, unknown>).filter(([, value]) => value !== undefined);
    if (!rows.length) return null;
    return <dl className={cn('grid max-h-40 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 overflow-auto text-xs', className)}>
      {rows.map(([name, value]) => <Fragment key={name}>
        <dt className="opacity-75">{name}</dt>
        <dd className="break-all font-mono">{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
      </Fragment>)}
    </dl>;
  }
  return <pre className={cn('max-h-40 overflow-auto whitespace-pre-wrap text-xs', className)}>{JSON.stringify(preview, null, 2)}</pre>;
}
