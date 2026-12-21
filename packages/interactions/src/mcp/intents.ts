/**
 * Outbound MCP calls, declared as data.
 *
 * An interaction's `effects` stay pure. What an interaction wants done
 * outside the engine is declared next to the catalog, as an *intent*: a
 * tool name and arguments built only from the committed event (ids,
 * numbers, enumerated values) and from constants written here. A host-side
 * dispatcher (`createMcpOutbox`) runs the intent after the event is
 * committed and records how it went by proposing a *result interaction*:
 * an enumerated outcome and declared numbers, never the tool's output.
 *
 * Which intents are pending and which are done is read off the event log,
 * so there is no second store to keep in step with it.
 *
 * @module
 */

import { interactionOf, paramsOf } from '../catalog.js';
import type {
  Catalog,
  Effect,
  HistoryPredicate,
  Id,
  InteractionContext,
  InteractionEvent,
  InteractionSpec,
  LogView,
  ParamSpec,
} from '../types.js';
import { isId } from '../vocabulary.js';
import { McpSurfaceError } from './errors.js';

/** Default id of the result interaction. */
export const DEFAULT_MCP_RESULT_ID = 'mcp_result';

/** Default upper bound of the result interaction's `event` parameter. */
export const DEFAULT_MCP_MAX_EVENTS = 1_000_000_000;

/**
 * The codes of the history guards of a result interaction. They are the
 * `detail` of a `history_failed` rejection.
 *
 * - `result_unknown_event`: `event` is not an accepted event of the
 *   interaction named by `intent`. That covers a `seq` that does not exist
 *   (or is not before this result), an event that was rejected, and one
 *   that committed some other interaction.
 * - `result_foreign_actor`: the event was committed by a different actor.
 * - `result_already_recorded`: the event already has a result. `started` is
 *   recorded at most once and never after a final outcome; a final outcome
 *   is recorded at most once.
 */
export const MCP_RESULT_GUARDS = {
  unknownEvent: 'result_unknown_event',
  foreignActor: 'result_foreign_actor',
  alreadyRecorded: 'result_already_recorded',
} as const;

/** Parameter names of an interaction built by {@link defineMcpResultInteraction}. */
export const MCP_RESULT_PARAMS = {
  /** `seq` of the event whose intent this is about. */
  event: 'event',
  /** The interaction that event committed (and that declares the intent). */
  intent: 'intent',
  outcome: 'outcome',
} as const;

/**
 * How a dispatch went. This list is all that is ever recorded about a call.
 *
 * - `started`: written just before the call is made. Not final.
 * - `ok`: the tool returned a final result without `isError`.
 * - `failed`: the tool returned `isError`, the client threw, or the result
 *   was not final (a task handle or an `input_required` round). A server
 *   that could not be asked what the tool does is not a `failed`: the
 *   intent stays pending and is retried by the next flush.
 * - `timed_out`: no answer within the timeout.
 * - `aborted`: the caller's `AbortSignal` fired during the call.
 * - `in_doubt`: a `started` mark was found with nothing after it (the host
 *   stopped mid-call), and the call was not made again.
 * - `blocked`: the call was not made: the tool is not listed by the
 *   server, or it may be destructive and the intent does not allow that.
 */
export const MCP_OUTCOMES = [
  'started',
  'ok',
  'failed',
  'timed_out',
  'aborted',
  'in_doubt',
  'blocked',
] as const;

export type McpOutcome = (typeof MCP_OUTCOMES)[number];

/** Every outcome except `started`. */
export type McpFinalOutcome = Exclude<McpOutcome, 'started'>;

/** A value written in the intent declaration and sent as is. */
export type McpConstant = string | number | boolean;

/**
 * Where one tool argument comes from. There are three sources and no
 * fourth: nothing a model wrote and no free text from the world can end up
 * in an argument, because the world holds none.
 *
 * - `{ param }`: a parameter of the committed event (an id or a number).
 *   With `map`, the id is looked up and the mapped constant is sent; an id
 *   missing from the map leaves the argument out.
 * - `{ event }`: a field of the committed event. `id` is the natural
 *   idempotency key.
 * - `{ const }`: a constant.
 */
export type McpArgument =
  | { readonly param: Id; readonly map?: Readonly<Record<Id, McpConstant>> }
  | { readonly event: 'id' | 'seq' | 'at' | 'actor' | 'interaction' }
  | { readonly const: McpConstant };

/** One outbound call, declared for one interaction. */
export interface McpIntentSpec {
  /** The MCP tool to call. */
  readonly tool: string;
  /** Passed to the client as `opts.server`, for clients that hold several. */
  readonly server?: string;
  readonly arguments?: Readonly<Record<string, McpArgument>>;
  /**
   * Allow the call even when the server does not mark the tool as
   * read-only or non-destructive. Default `false`: such a tool is not
   * called and the outcome is `blocked`.
   */
  readonly allowDestructive?: boolean;
  /** Timeout for this call in milliseconds. Default: the outbox's. */
  readonly timeoutMs?: number;
}

/** Validated intent declarations for one catalog. Build with {@link defineMcpIntents}. */
export interface McpIntents {
  readonly catalog: Catalog;
  /** Id of the result interaction. */
  readonly result: Id;
  /** Interaction id to intent. */
  readonly intents: Readonly<Record<Id, McpIntentSpec>>;
  /** Names of the result interaction's numeric fields, with their ranges. */
  readonly numbers: Readonly<Record<Id, Extract<ParamSpec, { kind: 'range' }>>>;
  /** Largest event `seq` a result can refer to. */
  readonly maxEvents: number;
}

export interface McpResultInteractionOptions {
  /** Default `mcp_result`. */
  readonly id?: Id;
  /** The interactions that declare an intent. */
  readonly intents: readonly Id[];
  /**
   * Numeric fields to record with every result (a status code, a count the
   * tool returned, a duration). Each is a range; a field the dispatcher has
   * no value for is recorded as its `min`.
   */
  readonly numbers?: Readonly<
    Record<Id, { readonly min: number; readonly max: number; readonly step?: number }>
  >;
  /** Upper bound of the `event` parameter. Default 1,000,000,000. */
  readonly maxEvents?: number;
  /** Never shown on a menu (the interaction is `offMenu`). */
  readonly description?: string;
  /**
   * Pure: what a recorded result changes in the world. Reads the outcome
   * with `ctx.id('outcome')`, the originating interaction with
   * `ctx.id('intent')` and the numeric fields with `ctx.number(name)`. The
   * actor is the actor of the originating event. Default: no effects.
   */
  readonly effects?: (ctx: InteractionContext) => readonly Effect[];
}

function fail(message: string): never {
  throw new McpSurfaceError('invalid_intents', message);
}

/**
 * What the log can tell about a result before it commits: the event it
 * names is an accepted one of the named interaction, by the same actor, and
 * has no result of this kind yet. Preconditions and constraints see only
 * the world, so this is what the engine needs history guards for.
 */
function resultGuards(resultId: Id): readonly HistoryPredicate[] {
  const referenced = (ctx: InteractionContext, log: LogView) => {
    const named = log.event(ctx.number(MCP_RESULT_PARAMS.event));
    return named?.verdict.status === 'accepted' &&
      named.interaction === ctx.id(MCP_RESULT_PARAMS.intent)
      ? named
      : undefined;
  };
  return [
    {
      code: MCP_RESULT_GUARDS.unknownEvent,
      test: (ctx, log) => referenced(ctx, log) !== undefined,
    },
    {
      code: MCP_RESULT_GUARDS.foreignActor,
      test: (ctx, log) => referenced(ctx, log)?.actor === ctx.actor,
    },
    {
      code: MCP_RESULT_GUARDS.alreadyRecorded,
      test: (ctx, log) => {
        const earlier = log.accepted(resultId, {
          [MCP_RESULT_PARAMS.event]: ctx.number(MCP_RESULT_PARAMS.event),
        });
        return ctx.id(MCP_RESULT_PARAMS.outcome) === 'started'
          ? earlier.length === 0
          : earlier.every((event) => event.params[MCP_RESULT_PARAMS.outcome] === 'started');
      },
    },
  ];
}

/**
 * Build the interaction through which the outcome of an outbound call
 * becomes an event. Parameters, in order: `event` (the `seq` of the event
 * that asked for the call), `intent` (that event's interaction), `outcome`
 * (one of {@link MCP_OUTCOMES}) and the declared `numbers`.
 *
 * It is `offMenu`: nothing that picks from a menu can pick it, and the MCP
 * tool surface does not let a caller propose it unless you list it.
 *
 * It also carries three history guards ({@link MCP_RESULT_GUARDS}), so the
 * engine itself refuses a result for an event that does not exist, was
 * committed by another actor or is already resolved. Such a result is
 * logged as a rejection and none of its effects apply.
 */
export function defineMcpResultInteraction(options: McpResultInteractionOptions): InteractionSpec {
  const id = options.id ?? DEFAULT_MCP_RESULT_ID;
  const what = `result interaction ${id}`;
  const maxEvents = options.maxEvents ?? DEFAULT_MCP_MAX_EVENTS;
  if (options.intents.length === 0 || !options.intents.every(isId)) {
    fail(`${what}: intents must be a non-empty list of interaction ids`);
  }
  if (options.intents.includes(id)) {
    fail(`${what}: it cannot have an intent of its own`);
  }
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) {
    fail(`${what}: maxEvents must be a positive integer`);
  }
  const params: Record<Id, ParamSpec> = {
    [MCP_RESULT_PARAMS.event]: {
      kind: 'range',
      min: 1,
      max: maxEvents,
      step: 1,
      description: 'The event that asked for the call.',
    },
    [MCP_RESULT_PARAMS.intent]: {
      kind: 'enum',
      values: [...new Set(options.intents)],
      description: 'The interaction that event committed.',
    },
    [MCP_RESULT_PARAMS.outcome]: {
      kind: 'enum',
      values: [...MCP_OUTCOMES],
      description: 'How the call went.',
    },
  };
  for (const [name, range] of Object.entries(options.numbers ?? {})) {
    if (Object.hasOwn(params, name)) {
      fail(`${what}: ${name} is a built-in parameter`);
    }
    params[name] = {
      kind: 'range',
      min: range.min,
      max: range.max,
      ...(range.step === undefined ? {} : { step: range.step }),
    };
  }
  const effects = options.effects ?? (() => []);
  return {
    id,
    description: options.description ?? 'Record how an outbound call went.',
    offMenu: true,
    params,
    history: resultGuards(id),
    effects,
  };
}

function isConstant(value: unknown): value is McpConstant {
  return (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

const EVENT_FIELDS = ['id', 'seq', 'at', 'actor', 'interaction'];

function checkArgument(what: string, spec: InteractionSpec, argument: unknown): void {
  if (argument === null || typeof argument !== 'object') {
    fail(`${what}: not an argument source`);
  }
  const source = argument as Record<string, unknown>;
  const keys = Object.keys(source);
  if (Object.hasOwn(source, 'param')) {
    if (!paramsOf(spec).some(([name]) => name === source['param'])) {
      fail(`${what}: the interaction has no such parameter`);
    }
    const map = source['map'];
    if (map !== undefined) {
      if (map === null || typeof map !== 'object' || !Object.values(map).every(isConstant)) {
        fail(`${what}: map values must be strings, numbers or booleans`);
      }
    }
    if (keys.some((key) => key !== 'param' && key !== 'map')) {
      fail(`${what}: a param source takes only param and map`);
    }
  } else if (Object.hasOwn(source, 'event')) {
    if (keys.length !== 1 || !EVENT_FIELDS.includes(source['event'] as string)) {
      fail(`${what}: event must be one of ${EVENT_FIELDS.join(', ')}`);
    }
  } else if (Object.hasOwn(source, 'const')) {
    if (keys.length !== 1 || !isConstant(source['const'])) {
      fail(`${what}: const must be a string, a number or a boolean`);
    }
  } else {
    fail(`${what}: an argument comes from param, event or const`);
  }
}

/**
 * Check intent declarations against a catalog and freeze them.
 *
 * `intents` maps an interaction id to the call that follows its commit.
 * `result` names the catalog's result interaction (default `mcp_result`),
 * which must have been built by {@link defineMcpResultInteraction} with
 * every one of those interaction ids in its `intents`.
 *
 * Throws `McpSurfaceError` (`invalid_intents`).
 */
export function defineMcpIntents(
  catalog: Catalog,
  options: {
    readonly intents: Readonly<Record<Id, McpIntentSpec>>;
    readonly result?: Id;
  }
): McpIntents {
  const resultId = options.result ?? DEFAULT_MCP_RESULT_ID;
  const result = interactionOf(catalog, resultId);
  if (!result) {
    fail(`result interaction ${resultId} is not in the catalog`);
  }
  if (result.target) {
    fail(`result interaction ${resultId}: a target is not allowed`);
  }
  const declared = result.params ?? {};
  const event = declared[MCP_RESULT_PARAMS.event];
  const intent = declared[MCP_RESULT_PARAMS.intent];
  const outcome = declared[MCP_RESULT_PARAMS.outcome];
  if (
    event?.kind !== 'range' ||
    event.min !== 1 ||
    (event.step ?? 1) !== 1 ||
    event.narrow !== undefined ||
    intent?.kind !== 'enum' ||
    intent.narrow !== undefined ||
    outcome?.kind !== 'enum' ||
    outcome.narrow !== undefined ||
    !MCP_OUTCOMES.every((value) => outcome.values.includes(value))
  ) {
    fail(`result interaction ${resultId} was not built by defineMcpResultInteraction`);
  }
  const guarded = new Set((result.history ?? []).map((guard) => guard.code));
  if (!Object.values(MCP_RESULT_GUARDS).every((code) => guarded.has(code))) {
    fail(
      `result interaction ${resultId} lacks the history guards of defineMcpResultInteraction (${Object.values(MCP_RESULT_GUARDS).join(', ')})`
    );
  }
  const numbers: Record<Id, Extract<ParamSpec, { kind: 'range' }>> = {};
  for (const [name, param] of Object.entries(declared)) {
    if (Object.values(MCP_RESULT_PARAMS).includes(name as 'event')) {
      continue;
    }
    if (param.kind !== 'range' || param.narrow !== undefined) {
      fail(`result interaction ${resultId}: ${name} must be a plain range`);
    }
    numbers[name] = param;
  }

  const intents: Record<Id, McpIntentSpec> = {};
  for (const [id, spec] of Object.entries(options.intents)) {
    const what = `intent of ${id}`;
    const interaction = interactionOf(catalog, id);
    if (!interaction) {
      fail(`${what}: the interaction is not in the catalog`);
    }
    if (id === resultId) {
      fail(`${what}: the result interaction cannot have an intent`);
    }
    if (!intent.values.includes(id)) {
      fail(`${what}: the result interaction does not list it in intents`);
    }
    if (typeof spec.tool !== 'string' || spec.tool.length === 0) {
      fail(`${what}: tool must be a non-empty string`);
    }
    if (spec.server !== undefined && typeof spec.server !== 'string') {
      fail(`${what}: server must be a string`);
    }
    if (
      spec.timeoutMs !== undefined &&
      !(typeof spec.timeoutMs === 'number' && Number.isFinite(spec.timeoutMs) && spec.timeoutMs > 0)
    ) {
      fail(`${what}: timeoutMs must be a positive number`);
    }
    const args: Record<string, McpArgument> = {};
    for (const [name, argument] of Object.entries(spec.arguments ?? {})) {
      checkArgument(`${what}, argument ${name}`, interaction, argument);
      args[name] = Object.freeze({
        ...argument,
        ...('map' in argument && argument.map ? { map: Object.freeze({ ...argument.map }) } : {}),
      });
    }
    intents[id] = Object.freeze({
      tool: spec.tool,
      ...(spec.server === undefined ? {} : { server: spec.server }),
      arguments: Object.freeze(args),
      allowDestructive: spec.allowDestructive === true,
      ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
    });
  }
  return Object.freeze({
    catalog,
    result: resultId,
    intents: Object.freeze(intents),
    numbers: Object.freeze(numbers),
    maxEvents: event.max,
  });
}

/**
 * The arguments an intent sends for one committed event. Pure: the same
 * event always gives the same arguments.
 */
export function buildMcpArguments(
  intent: McpIntentSpec,
  event: InteractionEvent
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [name, source] of Object.entries(intent.arguments ?? {})) {
    let value: unknown;
    if ('const' in source) {
      value = source.const;
    } else if ('event' in source) {
      value = event[source.event];
    } else {
      const raw = Object.hasOwn(event.params, source.param)
        ? event.params[source.param]
        : undefined;
      value =
        source.map === undefined
          ? raw
          : typeof raw === 'string' && Object.hasOwn(source.map, raw)
            ? source.map[raw]
            : undefined;
    }
    if (value !== undefined && value !== null) {
      args[name] = value;
    }
  }
  return args;
}

/** Where one intent stands, as read off the log. */
export interface McpOutboxEntry {
  /** `seq` of the event that asked for the call. */
  readonly seq: number;
  readonly eventId: Id;
  readonly interaction: Id;
  /**
   * `pending`: nothing recorded yet. `started`: a `started` mark and
   * nothing after it (in doubt). `done`: a final outcome is recorded.
   */
  readonly status: 'pending' | 'started' | 'done';
  /** The final outcome, when `done`. */
  readonly outcome?: McpFinalOutcome;
  /** `seq` of the event that recorded the final outcome, when `done`. */
  readonly resultSeq?: number;
}

/**
 * Read the state of every intent off a log: one entry per accepted event
 * whose interaction declares an intent, in log order. Pure, and it calls
 * nothing: replaying or verifying a log never dispatches.
 *
 * A result event counts only if it is accepted, names an event before it
 * that has an intent, names that event's interaction and has that event's
 * actor. The first final
 * outcome for an event stands; anything recorded after it is ignored.
 */
export function mcpOutboxState(
  intents: McpIntents,
  events: readonly InteractionEvent[]
): readonly McpOutboxEntry[] {
  const entries = new Map<number, McpOutboxEntry>();
  const actors = new Map<number, Id | null>();
  for (const event of events) {
    if (event.verdict.status !== 'accepted' || event.interaction === null) {
      continue;
    }
    if (event.interaction === intents.result) {
      const seq = event.params[MCP_RESULT_PARAMS.event];
      const entry = typeof seq === 'number' ? entries.get(seq) : undefined;
      const outcome = event.params[MCP_RESULT_PARAMS.outcome] as McpOutcome;
      if (
        !entry ||
        entry.status === 'done' ||
        entry.interaction !== event.params[MCP_RESULT_PARAMS.intent] ||
        // Only the originating actor's result counts: its effects act on
        // that actor, and another agent has no say in how this call went.
        actors.get(entry.seq) !== event.actor
      ) {
        continue;
      }
      entries.set(
        entry.seq,
        outcome === 'started'
          ? { ...entry, status: 'started' }
          : { ...entry, status: 'done', outcome, resultSeq: event.seq }
      );
    } else if (Object.hasOwn(intents.intents, event.interaction)) {
      actors.set(event.seq, event.actor);
      entries.set(event.seq, {
        seq: event.seq,
        eventId: event.id,
        interaction: event.interaction,
        status: 'pending',
      });
    }
  }
  return [...entries.values()];
}
