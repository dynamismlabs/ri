import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';
import { openInTarget } from '@/lib/fs/open-target';
import { homeOwnerProcedure, router } from '@/lib/trpc/init';
import { BACKUP_NAME } from './list';
import { suggestPlaces, validatePlace } from './places';
import { backupOverview, startBackupProcess } from './schedule';
import { MAX_KEEP, readBackupSettings, readRunning, updateBackupSettings } from './state';


/** Start `ri backup <args>`, or say why it can't start. */
function start(args: string[]): { started: true } {
  if (readRunning()) throw new TRPCError({ code: 'CONFLICT', message: 'A backup or check is already running.' });
  if (!startBackupProcess(args)) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: "This Ri can't start a backup here. Run `ri backup` in a terminal." });
  }
  return { started: true };
}

/**
 * Settings, Backups (docs/backups.md). Backups copy everything in the Home,
 * secrets included, to a folder on the computer running it, so only the
 * Home's owner sees or changes them: the person at a personal Home, a team's
 * owner on a team's server.
 */
export const backupsRouter = router({
  overview: homeOwnerProcedure.query(() => backupOverview()),
  places: homeOwnerProcedure.query(() => suggestPlaces()),
  setPlace: homeOwnerProcedure
    .input(z.object({ folder: z.string().min(1).max(1000).nullable() }).strict())
    .mutation(({ input }) => {
      if (input.folder === null) {
        updateBackupSettings({ place: null, placeChosen: true });
        return backupOverview();
      }
      const checked = validatePlace(input.folder);
      if (!checked.ok) throw new TRPCError({ code: 'BAD_REQUEST', message: checked.reason });
      updateBackupSettings({ place: checked.path, placeChosen: true });
      return backupOverview();
    }),
  setKeep: homeOwnerProcedure
    .input(z.object({ keep: z.number().int().min(1).max(MAX_KEEP) }).strict())
    .mutation(({ input }) => {
      updateBackupSettings({ keep: input.keep });
      return backupOverview();
    }),
  setAfter: homeOwnerProcedure
    .input(z.object({ command: z.string().max(4000).nullable() }).strict())
    .mutation(({ input }) => {
      updateBackupSettings({ after: input.command?.trim() ? input.command.trim() : null });
      return backupOverview();
    }),
  recoveryKey: homeOwnerProcedure.query(() => ({ key: readBackupSettings().recoveryKey })),
  backUpNow: homeOwnerProcedure.mutation(() => start(['run'])),
  check: homeOwnerProcedure
    .input(z.object({ name: z.string().regex(BACKUP_NAME) }).strict())
    .mutation(({ input }) => start(['check', input.name])),
  /**
   * Show the place, or one of this Home's backups there, in the computer's
   * file manager. Only for a browser on the computer running Ri, which sends
   * `x-ri-host` the way `/api/fs/open` requires (its comment says why), and
   * only for folders Ri itself lists, never a path from the request.
   */
  reveal: homeOwnerProcedure
    .input(z.object({ name: z.string().regex(BACKUP_NAME).optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      if (ctx.request.headers.get('x-ri-host') !== '1') {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Open it on the computer running Ri.' });
      }
      const overview = backupOverview();
      const folder = input.name ? overview.backups.find((b) => b.name === input.name)?.dir : overview.place;
      if (!folder) throw new TRPCError({ code: 'NOT_FOUND', message: `There's no backup named ${input.name} here.` });
      // Known from the last run, not by looking: the place may be a drive that stopped answering.
      if (!input.name && overview.backups.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'There are no backups there yet. Back up now to make the folder.' });
      }
      const opened = await openInTarget('finder', folder);
      if (!opened.ok) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: opened.message ?? "Ri couldn't open the folder." });
      return { ok: true as const };
    }),
});
