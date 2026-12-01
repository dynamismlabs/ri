'use client';
import { Card } from '@/components/system/card';

import { MenuAction } from '@/components/system/menu-action';

import { NativeSelect } from '@/components/system/native-select';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow, ArrowLeft, FileBox, Info, Loader2, MessageCircle, MoreHorizontal, PanelRightOpen, RefreshCw, RotateCcw, ScrollText, Server, Settings2 } from 'lucide-react';
import { trpc, trpcClient } from '@/lib/trpc/client';
import type { RouterOutputs } from '@/lib/trpc/router';
import { Button } from '@/components/system/button';
import { IntegrationLogo } from '@/components/integrations/integration-logo';
import { integrationMeta, starterPrompt } from '@/components/integrations/integration-meta';
import { useDashboard } from '@/contexts/dashboard-context';
import { mainChatKey } from '@/hooks/use-main-chat';
import { offerSourceToChat } from '@/lib/client/source-handoff';
import { ageLabel } from '@/lib/harness/rate-limit-display';
import { cn } from '@/lib/utils';
import { connectedAppsQuery } from './catalog';
import { ConnectedView } from './view';
import { EntrypointIcon } from './entrypoint-icon';
import { Tip } from '@/components/ui/tip';
import { IconButton } from '@/components/system/icon-button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/system/menu';
import { AppLogsDialog, installedApps, useAppControls } from '@/components/apps/app-status';
import { PersonalAppAccess } from '@/components/apps/personal-app-access';
import { useAllowApp } from '@/components/apps/allow-app';
import { AppSourcePanel } from '@/components/apps/app-source-panel';

type App = RouterOutputs['connectedApps']['catalog'][number];
type Entrypoint = App['entrypoints'][number];
type Navigate = (route: string, options?: { replace?: boolean }) => void;

/**
 * A connected service's page in Apps (docs/connected-mcp-apps.md). Chat is where
 * a service is used: Try in chat opens the conversation with the service
 * mentioned and a starter prompt written, and the agent picks the tools and
 * their inputs. The page has no tool forms.
 *
 * A standalone screen (a global entrypoint) opens full screen here: Open app,
 * or a click on its row in the rail's Apps flyout or ⌘K (`open`), calls that
 * tool with `{}` as OpenAI's MCP extensions spec has it. Once it opens, the URL
 * names the screen (`screen`), so a refresh reopens it rather than running the
 * entrypoint again. Opening it while it is open returns to it, and Reload
 * starts it over. `path` is OpenAI's deep link, the app-relative URL the
 * screen shows: it reaches a new screen at initialization and an open one as
 * `host-context-changed`. `result` reopens one of the recent interactive results.
 */
export function ConnectedAppPage({serverId, navigate, resultId, screenId, launch, deepLink}: {serverId: string; navigate: Navigate; resultId?: string; screenId?: string; launch?: string; deepLink?: string}) {
  const catalog = useQuery(connectedAppsQuery(0));
  const app = catalog.data?.find(item => item.id === serverId);
  const [open, setOpen] = useState<string | null>(resultId ?? null);
  const queryClient = useQueryClient();
  const page = `~connected/${serverId}`;
  const onScreen = useCallback((captureId: string, link?: string | null) => {
    navigate(`${page}?screen=${encodeURIComponent(captureId)}${link ? `&path=${encodeURIComponent(link)}` : ''}`, {replace: true});
    void queryClient.invalidateQueries({queryKey: trpc.connectedApps.catalog.queryKey()});
  }, [navigate, page, queryClient]);
  // A launch asked for in the URL (Open, the flyout, ⌘K) fills the window with its progress from the
  // first render, rather than showing the page until the request starts.
  const screen = useScreenLaunch(app, onScreen, !!launch && !screenId);
  // A click on the flyout row, ⌘K or a deep link is the person asking to open it, once per request.
  const handled = useRef<string | null>(null);
  useEffect(() => { if (!launch) handled.current = null; }, [launch]);
  useEffect(() => {
    const request = launch ? `${launch}\n${deepLink ?? ''}` : null;
    if (!request || handled.current === request || !app) return;
    handled.current = request;
    const entry = app.entrypoints.find(item => item.name === launch) ?? app.entrypoints[0];
    if (entry && app.available) void screen.open(entry, {deepLink});
    else screen.fail(app.available ? `${app.toolkitName} has no screen to open on its own. Try it in chat instead.` : 'Reconnect or turn on this account to open it.');
  }, [launch, deepLink, app, screen]);

  if (!app) return <NoScreen serverId={serverId} navigate={navigate} loading={catalog.isPending} error={catalog.error?.message ?? null}/>;
  const accounts = catalog.data?.filter(candidate => app.providerId ? candidate.providerId === app.providerId : candidate.id === app.id) ?? [];
  const recent = [...app.recent].sort((a, b) => b.created - a.created);
  // A result opened just now may not be in the cached list yet, and a screen that closed says so when it opens.
  const opened = open ? recent.find(item => item.id === open) ?? {id: open, chatId: undefined, title: app.toolkitName, launched: false} : null;
  const description = app.providerId ? integrationMeta(app.providerId).description : '';
  const fullScreen = !!screenId || screen.state.kind !== 'idle';
  const leaveScreen = () => { screen.reset(); navigate(page); };
  // The open screen's entrypoint, so Reload can start it over. A screen opened a moment ago may not be in the cached list yet.
  const screenTool = screenId ? app.recent.find(item => item.id === screenId)?.tool : undefined;
  const screenEntry = screenId ? app.entrypoints.find(entry => entry.name === screenTool) ?? (app.entrypoints.length === 1 ? app.entrypoints[0] : undefined) : undefined;

  const connection = () => navigate(app.providerId ? `?provider=${encodeURIComponent(app.providerId)}` : `?mcp=${encodeURIComponent(app.id)}`);
  // Back always leads to Apps. An open screen keeps its page (settings and details), Reload and the
  // connection one menu away, so the app fills the window when it's opened.
  const header = <header className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-2.5">
    <Button
      onClick={() => navigate('')}
      variant="ghost"
      size="sm"
    ><ArrowLeft size={14}/>Apps</Button>
    {fullScreen && <span className="min-w-0 truncate text-sm font-medium">{app.toolkitName}</span>}
    <div className="flex-1"/>
    {accounts.length > 1 && <NativeSelect aria-label="Connected account" value={app.id} onChange={event => navigate(`~connected/${event.target.value}`)} className={cn("max-w-48", 'w-auto')}>{accounts.map(account => <option key={account.id} value={account.id}>{account.account}</option>)}</NativeSelect>}
    {fullScreen
      ? <ScreenMenu app={app} onSettings={leaveScreen} onConnection={connection}
        reload={screenEntry && screen.state.kind === 'idle' ? () => void screen.open(screenEntry, {fresh: true}) : undefined}/>
      : <Button
        onClick={connection}
        variant="ghost"
        size="sm"
      ><Settings2 size={14}/>Connection</Button>}
  </header>;

  if (fullScreen) return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
    {header}
    <div className="flex min-h-0 flex-1 flex-col">
      {screen.state.kind === 'idle' && screenId
        ? <ConnectedView key={screenId} captureId={screenId} expanded appName={app.toolkitName} deepLink={deepLink}/>
        : <ScreenStatus app={app} screen={screen} onBack={leaveScreen}/>}
    </div>
  </div>;

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
    {header}
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 sm:px-8"><div className="mx-auto max-w-3xl space-y-8">
      <section className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <ServiceLogo app={app}/>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h1 className="text-lg font-semibold leading-tight">{app.toolkitName}</h1>
            {/* A custom server's account is the server itself, so say what it is rather than repeat its slug. */}
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{app.providerId ? app.account : app.app ? 'Your app' : 'MCP server you added'}</p>
          </div>
          {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
          {!app.available && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">Reconnect or turn on this account to use it.</p>}
          <div className="flex flex-wrap items-center gap-2">
            {app.entrypoints.map((entry, index) => <Button
              key={entry.name}
              disabled={!app.available}
              onClick={() => void screen.open(entry)}
              variant={index === 0 ? 'primary' : 'secondary'}
              size="md"
            >
              <EntrypointIcon icons={entry.icons} size={14}/>{app.entrypoints.length > 1 ? `Open ${entry.title}` : 'Open app'}
            </Button>)}
            <TryInChat app={app}/>
          </div>
          <AppPlaces app={app}/>
          <p className="max-w-prose text-xs text-muted-foreground">
            {app.standalone
              ? `Open ${app.toolkitName} on its own, or ask in chat. Mention it with @ and your agent uses this account.`
              : `${app.toolkitName} works in chat. Mention it with @ and your agent uses this account. Interactive results show in the conversation.`}
          </p>
        </div>
      </section>
      {app.app && <AppSourcePanel appId={app.app.id} appName={app.app.name} onOpenBuild={(id) => navigate(`build/${id}`)}/>}
      {app.app && <PersonalAppAccess appId={app.app.id} onRemoved={() => navigate('')}/>}
      {opened && <section aria-label="Open result">
        <ConnectedView key={opened.id} captureId={opened.id} chatId={opened.chatId} onClose={() => setOpen(null)}/>
      </section>}
      <section aria-labelledby="recent-results" className="space-y-2">
        <h2 id="recent-results" className="text-sm font-medium">Recent results</h2>
        {recent.length === 0
          ? <p className="text-xs text-muted-foreground">{app.views.length
            ? `When your agent uses ${app.views.map(view => view.title).join(', ')}, the interactive result shows in its chat, where it opens again any time, and the latest show here.`
            : `Screens you open show here.`}</p>
          : <Card as="ul" padding="none" surface="plain" className="divide-y divide-border">{recent.map(item => <li key={item.id}>
            {/* A screen reopens full screen. A chat's result opens here on the page. */}
            <MenuAction type="button" aria-pressed={item.id === open} onClick={() => item.launched ? navigate(`${page}?screen=${encodeURIComponent(item.id)}`) : setOpen(item.id === open ? null : item.id)}
              className="flex w-full items-center gap-3 text-left">
              <AppWindow size={14} className="shrink-0 text-muted-foreground"/>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{item.chatId ? 'From a chat · ' : ''}{ageLabel(new Date(item.created).toISOString())}</span>
            </MenuAction>
          </li>)}</Card>}
      </section>
    </div></div>
  </div>;
}

/**
 * A connection with nothing to show here yet. For a personal app that's usually because Ri isn't
 * allowed in it yet, so its tools and screens haven't loaded: the page says so and offers Allow. A
 * personal app that's connected but has no screens says how to use it instead: in chat.
 */
function NoScreen({serverId, navigate, loading, error}: {serverId: string; navigate: Navigate; loading: boolean; error: string | null}) {
  // Only once the catalog has answered without this connection: a service it lists never asks.
  const apps = useQuery({...trpc.personalApps.list.queryOptions(), enabled: !loading && !error});
  const allowApp = useAllowApp();
  const dashboard = useDashboard();
  const [failure, setFailure] = useState<string | null>(null);
  const personal = apps.data?.find(item => item.ri?.serverId === serverId || item.agents.some(place => place.serverId === serverId));
  const place = personal ? (personal.ri?.serverId === serverId ? personal.ri : personal.agents.find(item => item.serverId === serverId)!) : null;
  const toChat = () => { dashboard.goHome(); dashboard.showPanelTab('chat'); dashboard.setMobileTab('chat'); if (dashboard.isFocusMode) dashboard.exitFocusMode(); };
  const allow = async () => {
    setFailure(null);
    try { await allowApp.allow(serverId); }
    catch (e) { setFailure(e instanceof Error ? e.message : String(e)); }
  };
  let body: React.ReactNode;
  if (error) body = <p role="alert" className="text-destructive">{error}</p>;
  else if (loading || apps.isPending) body = <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 size={14} className="animate-spin"/>Loading app…</p>;
  else if (personal && place && place.status !== 'connected') body = <>
    <h1 className="text-lg font-semibold">{place.label} isn’t allowed in {personal.name} yet</h1>
    <p className="text-muted-foreground">{place.status === 'unavailable' && place.error ? `${place.error} ` : ''}Allow {place.label} in {personal.name} to open it here and use it in chat.</p>
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={allowApp.checking}
        onClick={() => void allow()}
        variant="primary"
        size="md"
      >{allowApp.checking && <Loader2 size={14} className="animate-spin"/>}Allow {place.label} in {personal.name}</Button>
      <Button
        onClick={() => navigate(`?mcp=${encodeURIComponent(serverId)}`)}
        variant="ghost"
        size="sm"
      ><Settings2 size={14}/>Connection</Button>
    </div>
  </>;
  else if (personal) body = <>
    <h1 className="text-lg font-semibold">{personal.name} has no screens to open</h1>
    <p className="text-muted-foreground">Use it in chat. Mention {personal.name} with @ and ask for what you need, or type / to use one of its prompts.</p>
    <div className="flex flex-wrap gap-2"><Button
      onClick={toChat}
      variant="secondary"
      size="md"
    ><MessageCircle size={14}/>Open chat</Button></div>
  </>;
  else body = <p className="text-muted-foreground">This connection doesn’t offer a screen. Use it in chat with @.</p>;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
    <header className="flex items-center gap-2 border-b border-border px-5 py-2.5"><Button
      onClick={() => navigate('')}
      variant="ghost"
      size="sm"
    ><ArrowLeft size={14}/>Apps</Button></header>
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 sm:px-8"><div className="mx-auto max-w-xl space-y-3 text-sm">
      {body}
      {failure && <p role="alert" className="text-xs text-destructive">{failure}</p>}
    </div></div>
    {allowApp.dialog}
  </div>;
}

/**
 * Where else the app opens: tabs it offers beside a chat (OpenAI's thread
 * entrypoint), from the app button by the composer, and the file types it
 * opens (its file entrypoint), from Open with on a file.
 */
function AppPlaces({app}: {app: App}) {
  if (!app.threads.length && !app.files.length) return null;
  return <ul className="space-y-1.5 text-xs text-muted-foreground">
    {app.threads.map(thread => <li key={thread.name} className="flex items-center gap-2">
      <PanelRightOpen size={13} className="shrink-0"/><span><span className="text-foreground">{thread.title}</span> opens beside any chat from the app button by the message box.</span>
    </li>)}
    {app.files.map(file => <li key={file.name} className="flex items-center gap-2">
      <FileBox size={13} className="shrink-0"/><span><span className="text-foreground">{file.title}</span> opens {file.extensions.join(', ')} files from Open with on the file.</span>
    </li>)}
  </ul>;
}

interface ScreenMenuProps {app: App; onSettings: () => void; onConnection: () => void; reload?: () => void}

/**
 * An open screen's ⋯ menu: Reload, the app's page (its settings and details) and its connection,
 * and for an app Ri installed on this computer, Restart and Logs as its card in Apps has them.
 */
function ScreenMenu(props: ScreenMenuProps) {
  const source = useQuery({...trpc.appBuilds.forApp.queryOptions({personalAppId: props.app.app?.id ?? ''}), enabled: !!props.app.app});
  const installed = source.data && installedApps([source.data]).length ? source.data : null;
  return installed ? <InstalledScreenMenu {...props} sourceId={installed.id}/> : <ScreenMenuItems {...props}/>;
}

function InstalledScreenMenu({sourceId, ...props}: ScreenMenuProps & {sourceId: string}) {
  const controls = useAppControls(sourceId);
  return <>
    {controls.restarting && <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 size={12} className="animate-spin"/>Restarting</span>}
    {controls.failure && <Tip label={controls.failure} onlyWhenTextHidden><span role="alert" tabIndex={0} className="max-w-64 truncate text-xs text-destructive">{controls.failure}</span></Tip>}
    <ScreenMenuItems {...props}>
      {controls.canControl && <MenuAction kind="menu" disabled={controls.restarting || controls.restart.isPending} onSelect={() => controls.restart.mutate()}><RotateCcw size={14}/>Restart</MenuAction>}
      {controls.canControl && <MenuAction kind="menu" onSelect={() => controls.setLogsOpen(true)}><ScrollText size={14}/>Logs</MenuAction>}
    </ScreenMenuItems>
    <AppLogsDialog sourceId={sourceId} name={props.app.toolkitName} open={controls.logsOpen} onOpenChange={controls.setLogsOpen}/>
  </>;
}

function ScreenMenuItems({app, onSettings, onConnection, reload, children}: ScreenMenuProps & {children?: React.ReactNode}) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <IconButton
        label={`More for ${app.toolkitName}`}
        tooltip="Settings, reload and more"
        variant="ghost"
        size="sm"
      ><MoreHorizontal size={16}/></IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {reload && <MenuAction kind="menu" onSelect={reload}><RefreshCw size={14}/>Reload</MenuAction>}
      <MenuAction kind="menu" onSelect={onSettings}><Info size={14}/>Settings and details</MenuAction>
      <MenuAction kind="menu" onSelect={onConnection}><Settings2 size={14}/>Connection</MenuAction>
      {children}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function ServiceLogo({app}: {app: App}) {
  if (app.providerId) return <IntegrationLogo providerId={app.providerId} name={app.toolkitName} size={56} className="rounded-2xl"/>;
  return <span aria-hidden className="inline-flex size-14 shrink-0 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><Server size={24}/></span>;
}

/**
 * Opens the person's main chat with the service mentioned and a starter
 * prompt written after it, ready to send, as ChatGPT's Try does. Nothing is
 * sent and no access changes.
 */
function TryInChat({app}: {app: App}) {
  const dashboard = useDashboard();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const prompt = starterPrompt(app.providerId, app.toolkitName);
  const start = async () => {
    setBusy(true); setFailure(null);
    try {
      if (!app.sourceRef) throw new Error('Reconnect this account to use it in chat.');
      const main = await queryClient.fetchQuery({queryKey: mainChatKey(null), queryFn: () => trpcClient.coordinatorChat.list.query({}), staleTime: 0});
      offerSourceToChat(main.session.id, app.sourceRef, {prompt});
      dashboard.goHome(); dashboard.showPanelTab('chat'); dashboard.setMobileTab('chat');
      if (dashboard.isFocusMode) dashboard.exitFocusMode();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'The chat could not open'); }
    finally { setBusy(false); }
  };
  return <>
    <Tip label={`Asks “${prompt}”`}>
      <Button
        disabled={busy || !app.available || !app.sourceRef}
        onClick={() => void start()}
        aria-description={`Asks “${prompt}”`}
        variant="secondary"
        size="md"
      >
        {busy ? <Loader2 size={14} className="animate-spin"/> : <MessageCircle size={14}/>}Try in chat
      </Button>
    </Tip>
    {failure && <p role="alert" className="w-full text-xs text-destructive">{failure}</p>}
  </>;
}

type ScreenState =
  | {kind: 'idle'}
  /** Asked for in the URL, before the request starts (the app may still be loading). */
  | {kind: 'pending'}
  | {kind: 'opening'; entry: Entrypoint}
  | {kind: 'approval'; entry: Entrypoint; viewId: string; invocationId: string; ids: string[]; preview?: unknown; deepLink?: string}
  | {kind: 'error'; entry?: Entrypoint; message: string};
type ScreenLaunch = ReturnType<typeof useScreenLaunch>;

/**
 * Opening a standalone screen: its global entrypoint runs with `{}` through the
 * ordinary approval gate. Leaving cancels an unanswered launch. A failure shows
 * as it is, and trying again is a new request rather than a replay.
 */
function useScreenLaunch(app: App | undefined, onScreen: (captureId: string, deepLink?: string | null) => void, pending = false) {
  const [state, setState] = useState<ScreenState>(pending ? {kind: 'pending'} : {kind: 'idle'});
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const active = useRef<{viewId: string; invocationId: string} | null>(null);
  // Each open, and each time the person leaves, starts a new attempt. An answer for an earlier one is dropped.
  const attempt = useRef(0);
  const serverId = app?.id;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (active.current) void trpcClient.connectedApps.cancel.mutate(active.current).catch(() => {});
    };
  }, []);
  const launch = useCallback(async (entry: Entrypoint, request: {viewId: string; invocationId: string}, link?: string) => {
    active.current = request;
    const mine = attempt.current;
    const result = await trpcClient.connectedApps.launch.mutate({viewId: request.viewId});
    if (!alive.current || attempt.current !== mine) return;
    if (result.kind === 'approval') { setState({kind: 'approval', entry, viewId: result.viewId, invocationId: request.invocationId, ids: result.ids, preview: result.preview, deepLink: link}); return; }
    active.current = null;
    setState({kind: 'idle'});
    onScreen(result.captureId, link);
  }, [onScreen]);
  const open = useCallback(async (entry: Entrypoint, options: {deepLink?: string; fresh?: boolean} = {}) => {
    if (!serverId) return;
    const mine = ++attempt.current;
    const current = () => alive.current && attempt.current === mine;
    setBusy(true);
    // Say it's opening now. Asking the app can take a while when it's starting up.
    setState({kind: 'opening', entry});
    try {
      const prepared = await trpcClient.connectedApps.prepare.mutate({serverId, name: entry.name, ...(options.deepLink ? {deepLink: options.deepLink} : {}), ...(options.fresh ? {fresh: true} : {})});
      // The screen is already open: return to it, with the deep link if any, rather than calling the entrypoint again.
      if (prepared.kind === 'open') { if (current()) { setState({kind: 'idle'}); onScreen(prepared.captureId, prepared.deepLink); } return; }
      const request = {viewId: prepared.viewId, invocationId: prepared.invocationId};
      // Left (or gone) while the app answered: don't open it after all.
      if (!current()) { await trpcClient.connectedApps.cancel.mutate(request); return; }
      await launch(entry, request, options.deepLink);
    } catch (e) { if (current()) { active.current = null; setState({kind: 'error', entry, message: e instanceof Error ? e.message : 'The app could not open'}); } }
    finally { if (alive.current) setBusy(false); }
  }, [serverId, launch, onScreen]);
  const decide = useCallback(async (approve: boolean) => {
    if (state.kind !== 'approval' || busy) return;
    setBusy(true);
    try {
      await trpcClient.connectedApps.approval.mutate({viewId: state.viewId, ids: state.ids, approve});
      if (!approve) {
        await trpcClient.connectedApps.cancel.mutate({viewId: state.viewId, invocationId: state.invocationId});
        if (!alive.current) return;
        active.current = null; setState({kind: 'idle'}); return;
      }
      if (!alive.current) return;
      setState({kind: 'opening', entry: state.entry});
      await launch(state.entry, {viewId: state.viewId, invocationId: state.invocationId}, state.deepLink);
    } catch (e) { if (alive.current) setState({kind: 'error', entry: state.entry, message: e instanceof Error ? e.message : 'The decision could not be saved'}); }
    finally { if (alive.current) setBusy(false); }
  }, [state, busy, launch]);
  const reset = useCallback(() => {
    attempt.current++;
    if (active.current) void trpcClient.connectedApps.cancel.mutate(active.current).catch(() => {});
    active.current = null; setState({kind: 'idle'});
  }, []);
  const fail = useCallback((message: string) => setState({kind: 'error', message}), []);
  return {state, busy, open, decide, reset, fail};
}

/** Opening, and after a while that it's still going, with a way back. Mounted as opening starts, so each attempt starts the wait over. */
function Opening({name, onBack}: {name: string; onBack: () => void}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_OPEN_MS);
    return () => clearTimeout(timer);
  }, []);
  return <div className="space-y-3">
    <p role="status" className="flex items-center justify-center gap-2 text-muted-foreground"><Loader2 size={14} className="animate-spin"/>Opening {name}…</p>
    {slow && <>
      <p className="text-muted-foreground">Still opening. {name} may be starting up, which can take a minute.</p>
      <Button
        onClick={onBack}
        variant="ghost"
        size="sm"
      >Back to {name}</Button>
    </>}
  </div>;
}

/** What fills the screen while it opens: progress, the approval it needs, or why it could not open. */
/** How long opening may take before the screen says it's still going and offers a way back. */
const SLOW_OPEN_MS = 6000;

function ScreenStatus({app, screen, onBack}: {app: App; screen: ScreenLaunch; onBack: () => void}) {
  const {state, busy} = screen;
  return <div className="flex flex-1 items-center justify-center p-8">
    <div className="w-full max-w-md space-y-4 text-center text-sm">
      {(state.kind === 'opening' || state.kind === 'pending') && <Opening name={app.toolkitName} onBack={onBack}/>}
      {state.kind === 'approval' && <div role="group" aria-label={`Allow ${app.toolkitName} to open`} className="space-y-3 rounded-xl bg-amber-500/10 p-4 text-left">
        <p>Allow {app.toolkitName} to open {state.entry.title}?</p>
        {state.preview != null && <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(state.preview, null, 2)}</pre>}
        <div className="flex gap-2"><Button
          disabled={busy}
          onClick={() => void screen.decide(true)}
          variant="primary"
          size="md"
        >Allow once</Button><Button
          disabled={busy}
          onClick={() => void screen.decide(false)}
          variant="ghost"
          size="sm"
        >Decline</Button></div>
      </div>}
      {state.kind === 'error' && <div role="alert" className="space-y-3">
        <p className="font-medium">{app.toolkitName} could not open</p>
        <p className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{state.message}</p>
        <div className="flex justify-center gap-2">
          {state.entry && <Button
            disabled={busy}
            onClick={() => void screen.open(state.entry!)}
            variant="secondary"
            size="sm"
          >Try again</Button>}
          <Button
            onClick={onBack}
            variant="ghost"
            size="sm"
          >Back to {app.toolkitName}</Button>
        </div>
      </div>}
    </div>
  </div>;
}
