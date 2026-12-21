/**
 * The engine as an MCP server surface: tools and resources an external
 * agent or MCP client can use to drive or watch a world.
 *
 * Nothing here gives a caller a way around the engine. The `propose` tool
 * calls `engine.propose()`, so every proposal is validated and logged like
 * any other, and what a caller sends is checked against the tool's own
 * schema before the engine sees it.
 *
 * @module
 */

import { interactionOf } from '../catalog.js';
import type { Engine } from '../engine.js';
import { serializeEvents } from '../log.js';
import { stableStringify } from '../serialize.js';
import type { EventMetadata, Id, InteractionEvent, Params, World } from '../types.js';
import { isAgent } from '../vocabulary.js';
import { beliefsOf, serializeWorld } from '../world.js';
import { McpSurfaceError } from './errors.js';
import { validateSchema, type SchemaIssue } from './schema.js';
import type {
  InteractionMcpResource,
  InteractionMcpSurface,
  InteractionMcpTool,
  InteractionMcpToolResult,
  JsonSchema,
  McpToolAnnotations,
} from './types.js';

/** The pattern every id matches, as a JSON Schema `pattern`. */
export const ID_SCHEMA_PATTERN = '^[a-z][a-z0-9_]{0,47}$';

/** Default `prefix` of the tool names and scheme of the resource URIs. */
export const DEFAULT_MCP_PREFIX = 'interactions';

/** Default and largest page of the event-log tool. */
export const DEFAULT_EVENT_PAGE = 50;
export const MAX_EVENT_PAGE = 500;

const MAX_PARAMS = 32;

/** Why a tool call was refused before it reached the engine. */
export type InteractionMcpErrorCode =
  /** The arguments do not fit the tool's input schema. */
  | 'invalid_input'
  /** The `authorize` hook said no (or threw). */
  | 'not_authorized'
  /** The engine itself threw (bad host-supplied metadata, a broken clock). */
  | 'engine_error';

/** A proposal on its way to the engine, as the `authorize` hook sees it. */
export interface InteractionMcpProposal {
  readonly actorId: Id;
  readonly interactionId: Id;
  /** Checked for shape only (id-shaped strings and finite numbers); the engine checks the domains. */
  readonly params: Params;
  readonly expectSeq?: number;
  /** Whatever the transport handed the tool handler (the SDK's `extra` / `ctx`). */
  readonly extra: unknown;
}

export interface InteractionMcpOptions {
  /**
   * The agents a caller of this surface may act as and read as. Required,
   * and there is no wildcard: to let a caller act as every agent, list
   * every agent. An empty list gives a surface that can only observe (and
   * that only with `observe: 'all'`).
   */
  readonly actors: readonly Id[];
  /** Leave out the `propose` tool. Default `false`. */
  readonly readOnly?: boolean;
  /**
   * What the read side shows.
   *
   * - `'own'` (default): the state tool shows the facts about the acting
   *   agent and that agent's own beliefs; the event tool shows only events
   *   whose actor is in `actors`; no resources are offered.
   * - `'all'`: every fact, the whole event log, and two resources (the
   *   world snapshot and the log), which include every agent's beliefs.
   *   For a spectator, a debugger or the host's own tools.
   */
  readonly observe?: 'own' | 'all';
  /**
   * With `observe: 'own'`, keep the `events` tool from telling how long the
   * whole log is. Default `false`, which keeps the exact paging hints.
   *
   * On, an answer has no `seq`; `nextAfter` is the `seq` of the last event
   * returned (the caller's `after` when the page is empty) instead of the
   * log position scanned up to; and `more` is true only when a further event
   * the caller may see exists, not when anything at all follows. The caller
   * still sees the `seq` of each of its own events, so gaps between them
   * show how many other events there were; and `available`, `param_domains`,
   * `state` and `propose` still answer with the log's `seq`, because
   * `expectSeq` needs it. Ignored with `observe: 'all'`.
   */
  readonly hideLogLength?: boolean;
  /**
   * Called for every proposal after the input check and before the engine.
   * Return `false` to refuse; the refusal is a tool error and nothing is
   * logged. A hook that throws refuses.
   */
  readonly authorize?: (proposal: InteractionMcpProposal) => boolean | Promise<boolean>;
  /**
   * The interactions that may be proposed. Default: every interaction that
   * is not `offMenu`. Off-menu interactions are host-driven (recording what
   * was heard, recording the result of an outbound call), so a caller can
   * propose one only if it is listed here.
   */
  readonly interactions?: readonly Id[];
  /**
   * With `observe: 'own'`, which facts an agent may read. Default: facts
   * whose subject is that agent. Ignored with `observe: 'all'`.
   */
  readonly visibleFact?: (fact: McpFact, actorId: Id) => boolean;
  /**
   * Metadata to attach to events proposed through this surface (a declared
   * `via` enum, say). Host-supplied and checked by the engine like any
   * metadata; a caller cannot set it.
   */
  readonly meta?: (proposal: InteractionMcpProposal) => EventMetadata | undefined;
  /** Tool-name prefix and resource URI scheme. Default `interactions`. */
  readonly prefix?: string;
  /** Override the `propose` tool's annotations (if committing can reach the outside world, say). */
  readonly proposeAnnotations?: McpToolAnnotations;
}

/** A fact as the state tool returns it. */
export interface McpFact {
  readonly attr: Id;
  readonly subject: Id;
  readonly object?: Id;
  readonly value: number | boolean | Id;
}

function result(structuredContent: Record<string, unknown>, isError = false) {
  const out: InteractionMcpToolResult = {
    content: [{ type: 'text', text: stableStringify(structuredContent) }],
    structuredContent,
    isError,
  };
  return out;
}

function refusal(error: InteractionMcpErrorCode, issues?: readonly SchemaIssue[]) {
  return result(issues === undefined ? { error } : { error, issues: [...issues] }, true);
}

function factsOf(world: World): McpFact[] {
  return Object.keys(world.facts)
    .sort()
    .map((key) => {
      const [attr = '', subject = '', object] = key.split('/');
      const value = world.facts[key] as McpFact['value'];
      return object === undefined ? { attr, subject, value } : { attr, subject, object, value };
    });
}

const READ_ONLY: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const ERROR_PROPERTIES: Readonly<Record<string, JsonSchema>> = {
  error: { type: 'string', enum: ['invalid_input', 'not_authorized', 'engine_error'] },
  issues: {
    type: 'array',
    items: {
      type: 'object',
      properties: { path: { type: 'string' }, keyword: { type: 'string' } },
      required: ['path', 'keyword'],
    },
  },
};

function output(properties: Readonly<Record<string, JsonSchema>>) {
  // No `required`: a refused call answers with `error` instead.
  return { type: 'object', properties: { ...properties, ...ERROR_PROPERTIES } } as const;
}

const ID: JsonSchema = { type: 'string', pattern: ID_SCHEMA_PATTERN };
const NULLABLE_ID: JsonSchema = { type: ['string', 'null'], pattern: ID_SCHEMA_PATTERN };
const PARAMS_OUT: JsonSchema = {
  type: 'object',
  additionalProperties: { type: ['string', 'number'] },
};
const DOMAINS: JsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      name: ID,
      kind: { type: 'string', enum: ['enum', 'range'] },
      label: { type: 'string' },
      final: { type: 'boolean' },
      options: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id: ID, label: { type: 'string' } },
          required: ['id', 'label'],
        },
      },
      min: { type: 'number' },
      max: { type: 'number' },
      step: { type: 'number' },
    },
    required: ['name', 'kind', 'label', 'final'],
  },
};

/**
 * Build the MCP tools and resources for one engine. The result is plain
 * descriptors: hand them to {@link registerInteractionMcp}, or to your own
 * transport.
 *
 * Tools (named `<prefix>_...`):
 *
 * - `available`: the menu for an agent.
 * - `param_domains`: the legal values of one interaction's parameters,
 *   given the ones chosen so far.
 * - `propose`: submit a proposal and get the verdict. A rejected proposal
 *   is a normal result that carries the reason; it is not an error. Left out
 *   with `readOnly`.
 * - `state`: facts and the agent's own beliefs.
 * - `events`: the event log, a page at a time.
 *
 * Resources (only with `observe: 'all'`): `<prefix>://world` and
 * `<prefix>://events`.
 *
 * Throws `McpSurfaceError` (`invalid_options`) for an actor that is not a
 * declared agent or an interaction that is not in the catalog.
 */
export function createInteractionMcpTools(
  engine: Engine,
  options: InteractionMcpOptions
): InteractionMcpSurface {
  const { catalog } = engine;
  const { vocabulary } = catalog;
  const prefix = options.prefix ?? DEFAULT_MCP_PREFIX;
  const observe = options.observe ?? 'own';
  const hideLogLength = observe === 'own' && options.hideLogLength === true;
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(prefix)) {
    throw new McpSurfaceError('invalid_options', 'prefix must be a short lower-case identifier');
  }
  if (!Array.isArray(options.actors)) {
    throw new McpSurfaceError('invalid_options', 'actors must list the agents a caller may act as');
  }
  const actors = [...new Set(options.actors)];
  for (const actor of actors) {
    if (!isAgent(vocabulary, actor)) {
      throw new McpSurfaceError('invalid_options', 'actors lists an agent that is not declared');
    }
  }
  const exposed =
    options.interactions === undefined
      ? catalog.order.filter((id) => interactionOf(catalog, id)?.offMenu !== true)
      : [...new Set(options.interactions)];
  for (const id of exposed) {
    if (!interactionOf(catalog, id)) {
      throw new McpSurfaceError('invalid_options', 'interactions lists an id outside the catalog');
    }
  }

  // An `enum` may not be empty, so a surface with no actors (or nothing to
  // propose) gets a pattern nothing matches instead.
  const NOTHING = '^(?!)';
  const actorSchema: JsonSchema =
    actors.length > 0
      ? { type: 'string', enum: actors, description: 'The agent to act or read as.' }
      : { type: 'string', pattern: NOTHING };
  const interactionSchema: JsonSchema =
    exposed.length > 0
      ? { type: 'string', enum: exposed, description: 'An interaction id from the menu.' }
      : { type: 'string', pattern: NOTHING };
  const paramsSchema: JsonSchema = {
    type: 'object',
    description:
      'Parameter values by name: an id from the options of the parameter, or a number from its range.',
    propertyNames: { pattern: ID_SCHEMA_PATTERN },
    maxProperties: MAX_PARAMS,
    additionalProperties: { type: ['string', 'number'], pattern: ID_SCHEMA_PATTERN },
  };

  const visibleFact =
    observe === 'all'
      ? () => true
      : (options.visibleFact ?? ((fact: McpFact, actorId: Id) => fact.subject === actorId));
  const visibleEvent = (event: InteractionEvent) =>
    observe === 'all' || (event.actor !== null && actors.includes(event.actor));

  function tool<Args>(
    name: string,
    spec: Omit<InteractionMcpTool, 'name' | 'handler'>,
    run: (
      args: Args,
      extra: unknown
    ) => InteractionMcpToolResult | Promise<InteractionMcpToolResult>
  ): InteractionMcpTool {
    return {
      name: `${prefix}_${name}`,
      ...spec,
      async handler(args, extra) {
        const issues = validateSchema(spec.inputSchema, args ?? {});
        if (issues.length > 0) {
          return refusal('invalid_input', issues);
        }
        try {
          return await run((args ?? {}) as Args, extra);
        } catch {
          // Whatever was thrown may quote the input; only the code leaves.
          return refusal('engine_error');
        }
      },
    };
  }

  const tools: InteractionMcpTool[] = [];

  tools.push(
    tool<{ actor: Id }>(
      'available',
      {
        title: 'Available interactions',
        description:
          'List what an agent may do right now: each interaction with the legal values of its ' +
          'parameters. Pass the returned seq back to propose as expectSeq.',
        inputSchema: {
          type: 'object',
          properties: { actor: actorSchema },
          required: ['actor'],
          additionalProperties: false,
        },
        outputSchema: output({
          actorId: ID,
          seq: { type: 'integer', minimum: 0 },
          interactions: {
            type: 'array',
            items: {
              type: 'object',
              properties: { id: ID, label: { type: 'string' }, params: DOMAINS },
              required: ['id', 'label', 'params'],
            },
          },
        }),
        annotations: READ_ONLY,
      },
      ({ actor }) => {
        const menu = engine.available(actor);
        return result({
          actorId: menu.actorId,
          seq: menu.seq,
          interactions: menu.interactions.filter((entry) => exposed.includes(entry.id)),
        });
      }
    )
  );

  tools.push(
    tool<{ actor: Id; interaction: Id; chosen?: Record<string, unknown> }>(
      'param_domains',
      {
        title: 'Parameter domains',
        description:
          'The legal values of the parameters of one interaction, in the order they are chosen, ' +
          'given the values chosen so far. A later parameter can depend on an earlier choice.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: actorSchema,
            interaction: interactionSchema,
            chosen: paramsSchema,
          },
          required: ['actor', 'interaction'],
          additionalProperties: false,
        },
        outputSchema: output({
          available: { type: 'boolean' },
          seq: { type: 'integer', minimum: 0 },
          params: DOMAINS,
        }),
        annotations: READ_ONLY,
      },
      ({ actor, interaction, chosen }) => {
        const domains = engine.paramDomains(actor, interaction, chosen ?? {});
        return result({
          available: domains !== null,
          seq: engine.world().seq,
          params: domains ?? [],
        });
      }
    )
  );

  if (options.readOnly !== true) {
    tools.push(
      tool<{ actor: Id; interaction: Id; params?: Params; expectSeq?: number }>(
        'propose',
        {
          title: 'Propose an interaction',
          description:
            'Submit one interaction for an agent. The engine validates it and answers accepted ' +
            'or rejected (with a reason code); either way one event is appended to the log. ' +
            'A rejection is a normal result, not an error.',
          inputSchema: {
            type: 'object',
            properties: {
              actor: actorSchema,
              interaction: interactionSchema,
              params: paramsSchema,
              expectSeq: {
                type: 'integer',
                minimum: 0,
                description: 'The seq the choice was made against; a stale one is rejected.',
              },
            },
            required: ['actor', 'interaction'],
            additionalProperties: false,
          },
          outputSchema: output({
            status: { type: 'string', enum: ['accepted', 'rejected'] },
            reason: ID,
            detail: ID,
            seq: { type: 'integer', minimum: 1 },
            eventId: ID,
            at: { type: 'number' },
            params: PARAMS_OUT,
          }),
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: false,
            ...options.proposeAnnotations,
          },
        },
        async ({ actor, interaction, params, expectSeq }, extra) => {
          const proposal: InteractionMcpProposal = {
            actorId: actor,
            interactionId: interaction,
            params: { ...params },
            ...(expectSeq === undefined ? {} : { expectSeq }),
            extra,
          };
          if (options.authorize) {
            let allowed = false;
            try {
              allowed = (await options.authorize(proposal)) === true;
            } catch {
              allowed = false;
            }
            if (!allowed) {
              return refusal('not_authorized');
            }
          }
          const meta = options.meta?.(proposal);
          const { verdict, event } = engine.propose(
            {
              actorId: actor,
              interactionId: interaction,
              params: proposal.params,
              ...(expectSeq === undefined ? {} : { expectSeq }),
            },
            meta
          );
          return result({
            ...verdict,
            seq: event.seq,
            eventId: event.id,
            at: event.at,
            params: event.params,
          });
        }
      )
    );
  }

  tools.push(
    tool<{ actor: Id }>(
      'state',
      {
        title: 'World state for an agent',
        description:
          observe === 'all'
            ? 'Every fact that has been set, and what this agent believes. A fact that was never set has its declared default and is not listed.'
            : 'The facts this agent may see, and what this agent believes. A fact that was never set has its declared default and is not listed.',
        inputSchema: {
          type: 'object',
          properties: { actor: actorSchema },
          required: ['actor'],
          additionalProperties: false,
        },
        outputSchema: output({
          actorId: ID,
          seq: { type: 'integer', minimum: 0 },
          time: { type: 'number' },
          facts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                attr: ID,
                subject: ID,
                object: ID,
                value: { type: ['string', 'number', 'boolean'] },
              },
              required: ['attr', 'subject', 'value'],
            },
          },
          beliefs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                claim: ID,
                subject: ID,
                holds: { type: 'boolean' },
                source: { type: 'string' },
                confidence: { type: 'number', minimum: 0, maximum: 1 },
                at: { type: 'number' },
              },
              required: ['claim', 'subject', 'holds', 'source', 'confidence', 'at'],
            },
          },
        }),
        annotations: READ_ONLY,
      },
      ({ actor }) => {
        const world = engine.world();
        return result({
          actorId: actor,
          seq: world.seq,
          time: world.time,
          facts: factsOf(world).filter((fact) => visibleFact(fact, actor) === true),
          beliefs: beliefsOf(world, actor),
        });
      }
    )
  );

  tools.push(
    tool<{ after?: number; limit?: number }>(
      'events',
      {
        title: 'Event log',
        description:
          (observe === 'all'
            ? 'The append-only event log'
            : 'The events of the agents this caller may act as') +
          ', oldest first, one page at a time. Pass nextAfter back as after to read on.',
        inputSchema: {
          type: 'object',
          properties: {
            after: {
              type: 'integer',
              minimum: 0,
              description: 'Return events with a seq above this. Default 0.',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: MAX_EVENT_PAGE,
              description: `Most events to return. Default ${DEFAULT_EVENT_PAGE}.`,
            },
          },
          additionalProperties: false,
        },
        outputSchema: output({
          events: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                seq: { type: 'integer', minimum: 1 },
                id: ID,
                at: { type: 'number' },
                actor: NULLABLE_ID,
                interaction: NULLABLE_ID,
                params: PARAMS_OUT,
                verdict: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', enum: ['accepted', 'rejected'] },
                    reason: ID,
                    detail: ID,
                  },
                  required: ['status'],
                },
                effects: { type: 'array', items: { type: 'object' } },
                meta: { type: 'object' },
              },
              required: ['seq', 'id', 'at', 'actor', 'interaction', 'params', 'verdict', 'effects'],
            },
          },
          nextAfter: { type: 'integer', minimum: 0 },
          more: { type: 'boolean' },
          seq: { type: 'integer', minimum: 0 },
        }),
        annotations: READ_ONLY,
      },
      ({ after = 0, limit = DEFAULT_EVENT_PAGE }) => {
        const all = engine.events();
        const page: InteractionEvent[] = [];
        // Events are stored in seq order, 1-based, so `after` is an index.
        let index = Math.min(after, all.length);
        if (hideLogLength) {
          // The cursor is the seq of the last event shown, and `more` looks
          // only for another visible event: neither says how far the log goes.
          let ahead = false;
          for (; index < all.length; index += 1) {
            const event = all[index];
            if (event && visibleEvent(event)) {
              if (page.length >= limit) {
                ahead = true;
                break;
              }
              page.push(event);
            }
          }
          const last = page[page.length - 1];
          return result({
            events: page,
            nextAfter: last ? last.seq : after,
            more: ahead,
          });
        }
        for (; index < all.length && page.length < limit; index += 1) {
          const event = all[index];
          if (event && visibleEvent(event)) {
            page.push(event);
          }
        }
        return result({
          events: page,
          nextAfter: index,
          more: index < all.length,
          seq: all.length,
        });
      }
    )
  );

  const resources: InteractionMcpResource[] = [];
  if (observe === 'all') {
    const resource = (
      name: string,
      title: string,
      description: string,
      text: () => string
    ): InteractionMcpResource => {
      const uri = `${prefix}://${name}`;
      return {
        uri,
        name: `${prefix}_${name}`,
        title,
        description,
        mimeType: 'application/json',
        read: () =>
          Promise.resolve({ contents: [{ uri, mimeType: 'application/json', text: text() }] }),
      };
    };
    resources.push(
      resource(
        'world',
        'World snapshot',
        'The current world: seq, time, every fact that has been set and the beliefs of every agent.',
        () => serializeWorld(engine.world())
      ),
      resource(
        'events',
        'Event log',
        'The whole append-only event log, in the format parseEvents reads.',
        () => serializeEvents(engine.events())
      )
    );
  }

  return Object.freeze({ tools: Object.freeze(tools), resources: Object.freeze(resources) });
}
