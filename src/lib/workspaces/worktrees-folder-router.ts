import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';
import { homeOwnerProcedure, viewerProcedure, router } from '@/lib/trpc/init';
import { WorktreesFolderError, setWorktreesFolder, worktreesFolderSettings } from './worktrees-folder';

/** This computer's worktrees folder, in Settings under This computer (worktrees-folder.ts). */
export const worktreesFolderRouter = router({
  settings: viewerProcedure.query(() => worktreesFolderSettings()),
  // Where every agent's new worktrees go on this computer, so only the Home's owner changes it.
  set: homeOwnerProcedure
    .input(z.object({ folder: z.string().max(1000).nullable() }).strict())
    .mutation(({ input }) => {
      try {
        return setWorktreesFolder(input.folder);
      } catch (error) {
        if (error instanceof WorktreesFolderError) {
          throw new TRPCError({ code: error.code === 'invalid' ? 'BAD_REQUEST' : 'PRECONDITION_FAILED', message: error.message });
        }
        throw error;
      }
    }),
});
