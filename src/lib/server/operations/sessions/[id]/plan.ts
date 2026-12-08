import { getRequestKey } from '@/lib/auth/request-key';
import { sessionAuthority, executionOperationFailure } from '@/lib/workspaces/access';
import { toChatEventDTOs } from '@/lib/api/dto/chat-event';
import { listPlanEvents } from '@/lib/db/queries';
import { reply, type OperationContext } from '@/lib/server/operation';
import { z as rpcZ } from 'zod/v4';

/**
 * A chat's stored plans (the agent's to-do list), oldest first. The plan box
 * at the end of the chat reads the latest, and the history tells it which step
 * each subagent was started for. The latest can sit far behind the loaded
 * transcript page once subagents stream their own steps.
 *
 * `GET /api/sessions/:id/plan`
 */
export async function GET(rpcInput: rpcZ.infer<typeof GETInput>, request: OperationContext) {
  try {
    const { id } = rpcInput.params;
    sessionAuthority(getRequestKey(request.headers), id, 'read');
    return reply(toChatEventDTOs(listPlanEvents(id)));
  } catch (err) {
    const denied = executionOperationFailure(err);
    if (denied) return denied;
    console.error('[GET /api/sessions/:id/plan]', err);
    return reply({ error: String(err) }, { status: 500 });
  }
}

export const GETInput = rpcZ.object({ params: rpcZ.object({ "id": rpcZ.string().min(1) }).strict() }).strict();
