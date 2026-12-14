import { getRequestKey } from '@/lib/auth/request-key';
import { executionAuthority, executionOperationFailure } from '@/lib/workspaces/access';
import { reply, type OperationContext } from '@/lib/server/operation';
import { z as rpcZ } from 'zod/v4';
/**
 * A workstream's scratchpad: one blob of Markdown per execution, shared by
 * every chat tab in it (the `scratchPad` column on `executions`, and
 * docs/scratchpad.md, "A workstream's pad").
 *
 * GET returns the current text. PUT replaces it, last write wins. The agent
 * reads the latest version when a message that mentions it is sent
 * (expandEntityMarkers), so write order doesn't matter for the model's view.
 */
import { getExecution, setExecutionScratchPad } from '@/lib/db/queries';

export async function GET(rpcInput: rpcZ.infer<typeof GETInput>, request: OperationContext) {
  try {
    const { id } = rpcInput.params;
    executionAuthority(getRequestKey(request.headers), id, 'read');
    const execution = getExecution(id);
    if (!execution) return reply({ error: 'Execution not found' }, { status: 404 });
    return reply({ scratchPad: execution.scratchPad });
  } catch (err) {
    const denied = executionOperationFailure(err);
    if (denied) return denied;
    console.error('[GET /api/executions/:id/scratchpad]', err);
    return reply({ error: String(err) }, { status: 500 });
  }
}

export async function PUT(rpcInput: rpcZ.infer<typeof PUTInput>, request: OperationContext) {
  try {
    const { id } = rpcInput.params;
    const next = rpcInput.body.scratchPad ?? null;
    executionAuthority(getRequestKey(request.headers), id, 'editChat');
    if (!getExecution(id)) return reply({ error: 'Execution not found' }, { status: 404 });
    return reply({ scratchPad: setExecutionScratchPad(id, next === '' ? null : next) });
  } catch (err) {
    const denied = executionOperationFailure(err);
    if (denied) return denied;
    console.error('[PUT /api/executions/:id/scratchpad]', err);
    return reply({ error: String(err) }, { status: 500 });
  }
}

export const GETInput = rpcZ.object({ params: rpcZ.object({ "id": rpcZ.string().min(1) }).strict() }).strict();
export const PUTInput = rpcZ.object({ params: rpcZ.object({ "id": rpcZ.string().min(1) }).strict(), body: rpcZ.object({ "scratchPad": rpcZ.union([rpcZ.null(), rpcZ.string()]).optional() }).strict().default({}) }).strict();
