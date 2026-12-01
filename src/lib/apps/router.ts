import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';
import { viewerProcedure as p, router } from '@/lib/trpc/init';
import { getAppSource, getAppSourceForApp, listAppSources } from '@/lib/db/queries';
import { safeReturnPath } from '@/lib/integrations/oauth-return';
import {
  AppBuildError, appBuildSettings, applyChange, createApp, discardChange, getAppJob, installApp, latestAppJob,
  recordAppSource, setAppBuildSettings, startChange,
} from './builder';
import { addCatalogApp, listCatalogApps, updateCatalogApp } from './catalog';
import { appLogs, appStatus, restartApp } from './status';
import { homeComputerName } from './home-computer';
import { isConnected, reconnectApp, removeApp } from './remove';
import { listPersonalApps } from '@/lib/integrations/apps';

/** New app and Change app (docs/personal-apps.md "Building and changing apps"). */
const id = z.string().min(1).max(200);

async function run<T>(operation: () => Promise<T> | T): Promise<T> {
  try { return await operation(); }
  catch (error) {
    if (error instanceof AppBuildError) {
      throw new TRPCError({ code: error.code === 'not_found' ? 'NOT_FOUND' : error.code === 'conflict' ? 'CONFLICT' : error.code === 'setup' ? 'PRECONDITION_FAILED' : 'BAD_REQUEST', message: error.message });
    }
    throw error;
  }
}

/** A source with its latest job, and whether Ri's connection to it still exists. */
const withJob = <T extends { id: string; personalAppId: string | null }>(source: T, connected = new Set(listPersonalApps().map((app) => app.id))) =>
  ({ ...source, job: latestAppJob(source.id), connected: isConnected(source, connected) });

export const appBuildsRouter = router({
  settings: p.query(() => appBuildSettings()),
  setSettings: p.input(z.object({ appsDir: z.string().max(1000).nullable().optional(), appKitCommand: z.string().max(500).nullable().optional() }).strict())
    .mutation(({ input }) => run(() => setAppBuildSettings(input))),
  list: p.query(() => {
    const connected = new Set(listPersonalApps().map((app) => app.id));
    return listAppSources().map((source) => withJob(source, connected));
  }),
  get: p.input(z.object({ id }).strict()).query(({ input }) => {
    const source = getAppSource(input.id);
    if (!source || source.removedAt) throw new TRPCError({ code: 'NOT_FOUND', message: 'That app isn’t in Ri anymore.' });
    return withJob(source);
  }),
  forApp: p.input(z.object({ personalAppId: id }).strict()).query(({ input }) => {
    const source = getAppSourceForApp(input.personalAppId);
    return source ? withJob(source) : null;
  }),
  create: p.input(z.object({ name: z.string().min(1).max(60) }).strict()).mutation(({ input }) => run(() => createApp(input))),
  recordSource: p.input(z.object({ personalAppId: id, name: z.string().min(1).max(60), folder: z.string().max(1000).nullable().optional(), gitUrl: z.string().max(1000).nullable().optional(), notes: z.string().max(4000).nullable().optional() }).strict())
    .mutation(({ input }) => run(() => recordAppSource(input))),
  install: p.input(z.object({ id, returnTo: z.string().max(2048).optional() }).strict())
    .mutation(({ input, ctx }) => run(() => installApp(input.id, ctx.request, safeReturnPath(input.returnTo) ?? undefined))),
  // Remove an app Ri installed, keeping its folder and data, and connect one that's installed but not connected (remove.ts).
  remove: p.input(z.object({ id, turnOffAccess: z.boolean().optional() }).strict()).mutation(({ input }) => run(() => removeApp(input.id, { turnOffAccess: input.turnOffAccess }))),
  reconnect: p.input(z.object({ id, returnTo: z.string().max(2048).optional() }).strict())
    .mutation(({ input, ctx }) => run(() => reconnectApp(input.id, ctx.request, safeReturnPath(input.returnTo) ?? undefined))),
  startChange: p.input(z.object({ id }).strict()).mutation(({ input }) => run(() => startChange(input.id))),
  applyChange: p.input(z.object({ id }).strict()).mutation(({ input }) => run(() => applyChange(input.id))),
  discardChange: p.input(z.object({ id }).strict()).mutation(({ input }) => run(() => discardChange(input.id))),
  job: p.input(z.object({ id }).strict()).query(({ input }) => getAppJob(input.id)),
  // The catalog of recommended apps (docs/personal-apps.md "The catalog").
  catalog: p.query(() => listCatalogApps()),
  addFromCatalog: p.input(z.object({ id: z.string().min(1).max(48), returnTo: z.string().max(2048).optional() }).strict())
    .mutation(({ input, ctx }) => run(() => addCatalogApp(input.id, ctx.request, safeReturnPath(input.returnTo) ?? undefined))),
  updateFromCatalog: p.input(z.object({ id, returnTo: z.string().max(2048).optional() }).strict())
    .mutation(({ input, ctx }) => run(() => updateCatalogApp(input.id, ctx.request, safeReturnPath(input.returnTo) ?? undefined))),
  // An installed app's state, Restart and Logs, from the kit's own commands (docs/personal-apps.md "Status, Restart and Logs").
  // With the computer it runs on, which the person named, for "Running on AI Mac Mini".
  status: p.input(z.object({ id, fresh: z.boolean().optional() }).strict())
    .query(async ({ input }) => ({ ...await appStatus(input.id, { fresh: input.fresh }), computer: homeComputerName() })),
  restart: p.input(z.object({ id }).strict()).mutation(({ input }) => run(() => restartApp(input.id))),
  logs: p.input(z.object({ id, lines: z.number().int().min(1).max(2000).optional(), since: z.string().max(40).optional(), change: z.boolean().optional() }).strict())
    .query(({ input }) => run(() => appLogs(input.id, input))),
});
