import { getNote, getStream, getTask, listContentChangedAt } from '@/lib/db/queries';
import { ftsSearch, hybridSearch, latestRecords, vectorSearch, type SearchHit } from '@/lib/embeddings/search';
import { isSearchPeriod, periodStart, SEARCH_PERIOD_IDS } from '@/lib/search/period';
import { reply, searchParams, type OperationContext } from '@/lib/server/operation';
import { z as rpcZ } from 'zod/v4';

// Compressed: this route can ship hundreds of KB of JSON, and Next 16
// does not compress route handlers. See lib/api/compression.ts.

export async function GET(rpcInput: rpcZ.infer<typeof GETInput>, _request: OperationContext) {
  try {
    const q = searchParams(rpcInput.query).get('q');
    const mode = (searchParams(rpcInput.query).get('mode') ?? 'hybrid') as
      | 'hybrid'
      | 'keyword'
      | 'vector';
    const limit = parseInt(searchParams(rpcInput.query).get('limit') ?? '100', 10);
    // Notes of one kind only, by their stored kind (docs/homes-spec.md §9.7).
    const kindParam = searchParams(rpcInput.query).get('kind');
    if (kindParam && kindParam !== 'note' && kindParam !== 'decision') {
      return reply({ error: 'kind is "note" or "decision".' }, { status: 400 });
    }
    const noteKind = (kindParam ?? undefined) as 'note' | 'decision' | undefined;
    // One type of record only, so a narrowed search fills its limit with that type.
    const typeParam = searchParams(rpcInput.query).get('type');
    if (typeParam && typeParam !== 'task' && typeParam !== 'note' && typeParam !== 'stream') {
      return reply({ error: 'type is "task", "note" or "stream".' }, { status: 400 });
    }
    // Only records made or changed lately, as far back as the period goes.
    const period = searchParams(rpcInput.query).get('period') ?? 'any';
    if (!isSearchPeriod(period)) {
      return reply({ error: `period is ${SEARCH_PERIOD_IDS.map((id) => `"${id}"`).join(', ')}.` }, { status: 400 });
    }
    const since = periodStart(period);
    const filter = { noteKind, entityType: (typeParam ?? undefined) as SearchHit['entityType'] | undefined, since };

    let hits: SearchHit[];

    if (!q || q.trim().length === 0) {
      // A period alone lists what's new in it. With neither there's nothing to look for.
      hits = since ? latestRecords(limit, filter) : [];
    } else if (mode === 'keyword') {
      hits = ftsSearch(q, limit, filter);
    } else if (mode === 'vector') {
      try {
        hits = await vectorSearch(q, limit, filter);
      } catch {
        // Fall back to keyword if embedding fails
        hits = ftsSearch(q, limit, filter);
      }
    } else {
      // hybrid (default)
      try {
        hits = await hybridSearch(q, { limit, ...filter });
      } catch {
        // Fall back to keyword if embedding fails
        hits = ftsSearch(q, limit, filter);
      }
    }

    // When each record's content last changed. A record without a version hasn't since it was made.
    const ids = (type: SearchHit['entityType']) => hits.filter((hit) => hit.entityType === type).map((hit) => hit.entityId);
    const changed = { task: listContentChangedAt('task', ids('task')), note: listContentChangedAt('note', ids('note')) };
    const results = hits.map(hit => {
      if (hit.entityType === 'task') {
        const entity = getTask(hit.entityId);
        return entity ? { ...entity, entityType: 'task' as const, score: hit.score, changedAt: changed.task.get(entity.id) ?? entity.createdAt } : null;
      }
      if (hit.entityType === 'note') {
        const entity = getNote(hit.entityId);
        return entity ? { ...entity, entityType: 'note' as const, score: hit.score, changedAt: changed.note.get(entity.id) ?? entity.createdAt } : null;
      }
      if (hit.entityType === 'stream') {
        const entity = getStream(hit.entityId);
        return entity ? { ...entity, entityType: 'stream' as const, score: hit.score, changedAt: entity.createdAt } : null;
      }
      return null;
    }).filter(result => result !== null);

    return reply(results);
  } catch (err) {
    console.error('[GET /api/search]', err);
    return reply({ error: String(err) }, { status: 500 });
  }
}

export const GETInput = rpcZ.object({ query: rpcZ.object({ "q": rpcZ.string().optional(), "mode": rpcZ.string().optional(), "limit": rpcZ.string().optional(), "kind": rpcZ.string().optional(), "type": rpcZ.string().optional(), "period": rpcZ.string().optional() }).strict().optional() }).strict().default({});
