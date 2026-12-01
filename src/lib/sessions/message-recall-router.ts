import { z } from 'zod/v4';
import { TRPCError } from '@trpc/server';
import { sharedProcedure, router } from '@/lib/trpc/init';
import { getChatSession, listRecallMessages } from '@/lib/db/queries';
import { sessionAuthority } from '@/lib/workspaces/access';

export const messageRecallRouter = router({
  list: sharedProcedure.input(z.object({ sessionId: z.string().min(1).max(128) }).strict()).query(({ input, ctx }) => {
    const authority = sessionAuthority(ctx.key, input.sessionId, 'read');
    if (!getChatSession(input.sessionId)) throw new TRPCError({ code: 'NOT_FOUND', message: 'Chat not found' });
    const authorMemberId = authority?.member.id ?? null;
    return { authorMemberId, messages: listRecallMessages(input.sessionId, authorMemberId) };
  }),
});
