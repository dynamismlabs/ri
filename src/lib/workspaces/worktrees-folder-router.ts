import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';
import { homeOwnerProcedure, router } from '@/lib/trpc/init';
import { WorktreesFolderError, setWorktreesFolder, worktreesFolderSettings } from './worktrees-folder';

/**
 * This computer's worktrees folder, in Settings under This computer (worktrees-folder.ts). Where
 * every agent's new worktrees go on the computer running this Home, so only the Home's owner reads
 * or changes it: the person at a personal Home, a team's owner on a team's server.
 */
export const worktreesFolderRouter = router({
  settings: homeOwnerProcedure.query(() => worktreesFolderSettings()),
  set: homeOwnerProcedure
    .input(z.object({ folder: z.string().max(1000).nullable() }).strict())
    .mutation(async ({ input }) => {
      try {
        return await setWorktreesFolder(input.folder);
      } catch (error) {
        if (error instanceof WorktreesFolderError) {
          throw new TRPCError({ code: error.code === 'invalid' ? 'BAD_REQUEST' : 'PRECONDITION_FAILED', message: error.message });
        }
        throw error;
      }
    }),
});
