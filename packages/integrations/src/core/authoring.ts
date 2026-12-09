/**
 * The authoring API (§4) — the open-source contribution surface. A simple action
 * is ~5 lines; integrations grow with capabilities, not ceremony. `httpAction` is
 * the config-first path for ordinary REST; `action` is the escape hatch for real
 * logic. Both compile to the same `Action`.
 *
 * The helpers are generic over the Zod schema and infer the *parsed* (output)
 * input type, so `.default()`/`.optional()` fields are handled correctly — the
 * handler always sees post-parse values.
 */
import type { z } from 'zod';
import type { Action, ActionContext, HttpRequest, Provider, RiskLevel, Toolkit } from './types';
import { IntegrationError } from './errors';

export function defineProvider(provider: Provider): Provider {
  return provider;
}

export function defineToolkit(toolkit: Toolkit): Toolkit {
  // The upfront-consent bundle defaults to the union of the actions' scopes (§3), so a
  // host that connects a whole toolkit requests exactly what its actions need — no
  // hand-maintained list to drift out of sync (the bug behind P2-b).
  if (toolkit.scopes) return toolkit;
  const scopes = [...new Set(toolkit.actions.flatMap((a) => a.scopes ?? []))];
  return { ...toolkit, scopes };
}

export interface ActionSpec<S extends z.ZodTypeAny, O> {
  id: string;
  description: string;
  input: S;
  output?: z.ZodType<O>;
  scopes?: string[];
  mutating?: boolean;
  risk?: RiskLevel;
  /** Mark superseded — kept callable; projections annotate the description (the id is a contract). */
  deprecated?: boolean;
  /** The replacement action id, surfaced in the projected description when `deprecated`. */
  replacedBy?: string;
  /** It reaches people or systems beyond the person's own accounts (see `Action.openWorld`). */
  openWorld?: boolean;
  execute(ctx: ActionContext, input: z.output<S>): Promise<O>;
}

/** Custom-handler action — for anything `httpAction` can't express declaratively. */
export function action<S extends z.ZodTypeAny, O>(spec: ActionSpec<S, O>): Action<z.output<S>, O> {
  return {
    id: spec.id,
    description: spec.description,
    input: spec.input as unknown as z.ZodType<z.output<S>>,
    ...(spec.output ? { output: spec.output } : {}),
    ...(spec.scopes ? { scopes: spec.scopes } : {}),
    ...(spec.mutating !== undefined ? { mutating: spec.mutating } : {}),
    ...(spec.risk ? { risk: spec.risk } : {}),
    ...(spec.deprecated !== undefined ? { deprecated: spec.deprecated } : {}),
    ...(spec.replacedBy ? { replacedBy: spec.replacedBy } : {}),
    ...(spec.openWorld !== undefined ? { openWorld: spec.openWorld } : {}),
    execute: spec.execute,
  };
}

/** The request descriptor an `httpAction` produces from its (validated) input. */
export type HttpActionRequest = Omit<HttpRequest, 'mutating' | 'signal'>;

export interface HttpActionSpec<S extends z.ZodTypeAny, O> {
  id: string;
  description: string;
  /** PURE domain input (Zod object). No `account` — the projection injects it (§6/§11). */
  input: S;
  scopes?: string[];
  mutating?: boolean;
  risk?: RiskLevel;
  /** Mark superseded — kept callable; projections annotate the description (the id is a contract). */
  deprecated?: boolean;
  /** The replacement action id, surfaced in the projected description when `deprecated`. */
  replacedBy?: string;
  /**
   * Build the request from validated input. The second arg exposes the connection's stored
   * `config` (per-connection metadata captured at connect — e.g. Jira `cloudId`, QuickBooks
   * `realmId`) so instance-scoped providers build their URL WITHOUT the agent passing a site id.
   */
  request: (input: z.output<S>, ctx: HttpActionContext) => HttpActionRequest;
  /** Map the raw response to the action's output. Omit to return the raw body. */
  output?: (raw: unknown) => O;
}

/** What an `httpAction`'s `request` can read about the connection (secret-free). */
export interface HttpActionContext {
  config: Record<string, unknown>;
}

/** Config-first REST action: `request` builds the call, `output` shapes the result. */
export function httpAction<S extends z.ZodTypeAny, O = unknown>(spec: HttpActionSpec<S, O>): Action<z.output<S>, O> {
  const mutating = spec.mutating ?? false;
  return {
    id: spec.id,
    description: spec.description,
    input: spec.input as unknown as z.ZodType<z.output<S>>,
    ...(spec.scopes ? { scopes: spec.scopes } : {}),
    mutating,
    ...(spec.risk ? { risk: spec.risk } : {}),
    ...(spec.deprecated !== undefined ? { deprecated: spec.deprecated } : {}),
    ...(spec.replacedBy ? { replacedBy: spec.replacedBy } : {}),
    async execute(ctx: ActionContext, input: z.output<S>): Promise<O> {
      const req = spec.request(input, { config: ctx.config });
      const raw = await ctx.http.request<unknown>({ ...req, mutating });
      if (!spec.output) return raw as O;
      try {
        return spec.output(raw);
      } catch (error) {
        throw unreadableResponse(error) ?? error;
      }
    },
  };
}

/**
 * A response that fails an action's output schema is the provider's shape, not the caller's
 * mistake. Say where in a sentence (a Zod error's own message is its issues as JSON, which a
 * person reading an app's error can't use), and call it `provider_error`, as the runtime's
 * own output check does.
 */
function unreadableResponse(error: unknown): IntegrationError | null {
  const issues = (error as { issues?: unknown } | null)?.issues;
  if ((error as { name?: unknown } | null)?.name !== 'ZodError' || !Array.isArray(issues)) return null;
  const where = (issues as { path?: (string | number)[]; message?: string }[])
    .slice(0, 3)
    .map((issue) => `${issue.path?.length ? issue.path.join('.') : 'the response'}: ${issue.message ?? 'unexpected value'}`);
  if (issues.length > 3) where.push(`${issues.length - 3} more`);
  return new IntegrationError('provider_error', `The service sent a response Ri couldn't read (${where.join('; ')})`, { cause: error });
}
