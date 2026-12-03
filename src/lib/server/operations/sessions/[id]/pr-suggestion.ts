import { getRequestKey } from '@/lib/auth/request-key';
import { getChatSessionWithExecution, getWorkspace } from '@/lib/db/queries';
import { githubAnswerOnOwner } from '@/lib/executor/owner-git';
import { answerResult, reply, type OperationContext } from '@/lib/server/operation';
import { prSuggestionResponseSchema } from '@/lib/server/remote-contracts';
import { sessionAuthority, executionOperationFailure } from '@/lib/workspaces/access';
import { z } from 'zod/v4';

/** Validate a candidate against this agent's repository, without branch fallback. */
export async function GET(input: z.infer<typeof GETInput>, request: OperationContext) {
  try {
    const { id } = input.params;
    sessionAuthority(getRequestKey(request.headers), id, 'read');
    const session = getChatSessionWithExecution(id);
    if (!session) return reply({ error: 'Session not found' }, { status: 404 });
    const ws = session.workspaceId ? getWorkspace(session.workspaceId) : null;
    if (!session.executionId || session.prNumber != null || !ws?.isGit) return reply({ pr: null });
    return answerResult(await githubAnswerOnOwner(id, {
      op: 'pr_suggestion', number: input.number, repo: input.repo ?? null,
    }), prSuggestionResponseSchema);
  } catch (error) {
    const denied = executionOperationFailure(error);
    if (denied) return denied;
    throw error;
  }
}

export const GETInput = z.object({
  params: z.object({ id: z.string().min(1) }).strict(),
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
}).strict();
