import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';
import { openInTarget } from '@/lib/fs/open-target';
import { homeOwnerProcedure, router } from '@/lib/trpc/init';
import { rcloneRemotes } from './cloud';
import { BACKUP_NAME } from './list';
import { PlaceError, addCloudPlace, addFolderPlace, confirmPlaces, removePlace, setPlaceKeep } from './manage';
import { suggestPlaces } from './places';
import { backupOverview, startBackupProcess } from './schedule';
import { MAX_KEEP, readBackupSettings, readRunning, updateBackupSettings } from './state';

const placeId = z.string().min(1).max(64);

/** A place change, with its refusal as a request error. */
async function changePlaces(change: () => unknown): Promise<ReturnType<typeof backupOverview>> {
  try {
    await change();
  } catch (error) {
    if (error instanceof PlaceError) throw new TRPCError({ code: 'BAD_REQUEST', message: error.message });
    throw error;
  }
  return backupOverview();
}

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
  /** Places Ri can see here, and the cloud storage rclone has set up. */
  places: homeOwnerProcedure.query(async () => ({ suggestions: suggestPlaces(), rclone: await rcloneRemotes() })),
  addFolder: homeOwnerProcedure
    .input(z.object({ folder: z.string().min(1).max(1000).nullable(), label: z.string().max(100).optional() }).strict())
    .mutation(({ input }) => changePlaces(() => addFolderPlace(input.folder, { label: input.label }))),
  addCloud: homeOwnerProcedure
    .input(z.object({ remote: z.string().min(2).max(1000), label: z.string().max(100).optional() }).strict())
    .mutation(({ input }) => changePlaces(() => addCloudPlace(input.remote, { label: input.label }))),
  removePlace: homeOwnerProcedure
    .input(z.object({ id: placeId }).strict())
    .mutation(({ input }) => changePlaces(() => removePlace(input.id))),
  /** Keep the places as they are and count it as chosen (backups staying on this computer, on purpose). */
  confirmPlaces: homeOwnerProcedure.mutation(() => changePlaces(() => confirmPlaces())),
  /** One place's own keep, or null to follow the settings' number. */
  setPlaceKeep: homeOwnerProcedure
    .input(z.object({ id: placeId, keep: z.number().int().min(1).max(MAX_KEEP).nullable() }).strict())
    .mutation(({ input }) => changePlaces(() => setPlaceKeep(input.id, input.keep))),
  setKeep: homeOwnerProcedure
    .input(z.object({ keep: z.number().int().min(1).max(MAX_KEEP) }).strict())
    .mutation(({ input }) => {
      updateBackupSettings({ keep: input.keep });
      return backupOverview();
    }),
  recoveryKey: homeOwnerProcedure.query(() => ({ key: readBackupSettings().recoveryKey })),
  backUpNow: homeOwnerProcedure.mutation(() => start(['run'])),
  check: homeOwnerProcedure
    .input(z.object({ placeId, name: z.string().regex(BACKUP_NAME) }).strict())
    .mutation(({ input }) => start(['check', input.name, '--place', input.placeId])),
  /**
   * Show a folder place, or one of this Home's backups there, in the computer's
   * file manager. Only for a browser on the computer running Ri, which sends
   * `x-ri-host` the way `/api/fs/open` requires (its comment says why), and
   * only for folders Ri itself lists, never a path from the request.
   */
  reveal: homeOwnerProcedure
    .input(z.object({ placeId, name: z.string().regex(BACKUP_NAME).optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      if (ctx.request.headers.get('x-ri-host') !== '1') {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Open it on the computer running Ri.' });
      }
      const place = backupOverview().places.find((p) => p.id === input.placeId);
      if (!place || place.kind !== 'folder') throw new TRPCError({ code: 'NOT_FOUND', message: 'That place is not a folder on this computer.' });
      const folder = input.name ? place.backups.find((b) => b.name === input.name)?.dir : place.location;
      if (!folder) throw new TRPCError({ code: 'NOT_FOUND', message: `There's no backup named ${input.name} in ${place.label}.` });
      // Known from the last run, not by looking: the place may be a drive that stopped answering.
      if (!input.name && place.backups.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'There are no backups there yet. Back up now to make the folder.' });
      }
      const opened = await openInTarget('finder', folder);
      if (!opened.ok) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: opened.message ?? "Ri couldn't open the folder." });
      return { ok: true as const };
    }),
});
