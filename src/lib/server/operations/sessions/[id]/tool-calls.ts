import { getRequestKey } from '@/lib/auth/request-key';
import { sessionAuthority, executionOperationFailure } from '@/lib/workspaces/access';
import { toChatEventDTOs } from '@/lib/api/dto/chat-event';
import { listToolCallEvents } from '@/lib/db/queries';
import { reply, type OperationContext } from '@/lib/server/operation';
import { z as rpcZ } from 'zod/v4';

/** Call ids per request. A page rarely misses more than a few launches. */
const MAX_IDS = 50;

/**
 * Tool calls by id, with their results. The transcript asks for the launch
 * rows of subagents whose steps are on the loaded page while the launch is
 * further back, so those steps render inside their subagent.
 */
export async function GET(rpcInput: rpcZ.infer<typeof GETInput>, request: OperationContext) {
  try {
    const { id } = rpcInput.params;
    sessionAuthority(getRequestKey(request.headers), id, 'read');
    const ids = rpcInput.query.ids
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, MAX_IDS);
    return reply(toChatEventDTOs(listToolCallEvents(id, ids)));
  } catch (err) {
    const denied = executionOperationFailure(err);
    if (denied) return denied;
    console.error('[sessions.toolCallsGet]', err);
    return reply({ error: String(err) }, { status: 500 });
  }
}

export const GETInput = rpcZ.object({
  params: rpcZ.object({ id: rpcZ.string().min(1) }).strict(),
  query: rpcZ.object({ ids: rpcZ.string() }).strict(),
}).strict();
