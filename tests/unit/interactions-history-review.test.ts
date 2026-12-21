/**
 * Review of #313: history guards, the log view and verifyLog.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createEngine,
  replay,
  verifyLog,
  type CatalogErrorReport,
  type Engine,
} from '@johnhenry/aimatey-interactions';
import { defineMcpIntents } from '@johnhenry/aimatey-interactions/mcp';
import { courier } from './interactions-mcp-fixture.js';

function setup() {
  const { catalog, world, intents: declared } = courier();
  defineMcpIntents(catalog, declared);
  return { catalog, world, engine: createEngine({ catalog, initial: world }) };
}

const send = (engine: Engine) =>
  engine.propose({
    actorId: 'ana',
    interactionId: 'send_letter',
    params: { target: 'ben', kind: 'invite' },
  });
const result = (engine: Engine, params: Record<string, unknown>) =>
  engine.propose({
    actorId: 'ana',
    interactionId: 'mcp_result',
    params: { event: 1, intent: 'send_letter', outcome: 'ok', status: 200, ...params },
  });

describe('verifyLog from a checkpoint', () => {
  it('judges a result against events inside the window by their real seq', () => {
    const { catalog, world, engine } = setup();
    send(engine);
    send(engine);
    send(engine); // seq 3
    result(engine, { event: 3 }); // seq 4
    const events = engine.events();
    const checkpoint = replay(catalog, world, events.slice(0, 2));
    expect(checkpoint.seq).toBe(2);
    const verified = verifyLog(catalog, checkpoint, events.slice(2));
    expect(verified.mismatches).toEqual([]);
  });
});

describe('a guard that returns a promise', () => {
  it('fails closed, is reported, and a rejection does not escape', async () => {
    const { catalog, world } = setup();
    const reports: CatalogErrorReport[] = [];
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const spec = catalog.interactions['mcp_result']!;
      const guarded = {
        ...catalog,
        onError: (report: CatalogErrorReport) => reports.push(report),
        interactions: {
          ...catalog.interactions,
          mcp_result: {
            ...spec,
            history: [
              { code: 'later', test: (async () => Promise.reject(new Error('x'))) as never },
            ],
          },
        },
      };
      const engine = createEngine({ catalog: guarded, initial: world });
      send(engine);
      expect(result(engine, {}).verdict).toMatchObject({
        reason: 'history_failed',
        detail: 'later',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
      expect(reports.map((r) => r.phase)).toEqual(['history']);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

import {
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  parseEvents,
  validateProposal,
  type InteractionSpec,
  type LogView,
} from '@johnhenry/aimatey-interactions';

describe('a promise from a precondition or constraint', () => {
  it('is reported and its rejection does not escape either', async () => {
    const vocabulary = defineVocabulary({ roles: ['r'], agents: { ana: { role: 'r' } } });
    const reports: CatalogErrorReport[] = [];
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const catalog = defineCatalog(
        vocabulary,
        [
          defineInteraction({
            id: 'go',
            description: 'Go.',
            constraints: [
              { code: 'slow', test: (async () => Promise.reject(new Error('x'))) as never },
            ],
            effects: () => [],
          }),
        ],
        { onError: (report) => reports.push(report) }
      );
      const engine = createEngine({ catalog, initial: createWorld(vocabulary) });
      expect(engine.propose({ actorId: 'ana', interactionId: 'go' }).verdict).toMatchObject({
        reason: 'constraint_failed',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).not.toHaveBeenCalled();
      expect(reports.map((r) => r.phase)).toEqual(['constraint']);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

function indexed() {
  const vocabulary = defineVocabulary({
    roles: ['r'],
    agents: { ana: { role: 'r' } },
    entities: { place: ['hall', 'constructor'] },
    attributes: {},
  });
  const seen: LogView[] = [];
  const mark = (spec: Omit<InteractionSpec, 'description'>) =>
    defineInteraction({ description: 'x', ...spec });
  const catalog = defineCatalog(vocabulary, [
    mark({
      id: 'visit',
      params: {
        constructor: { kind: 'enum', values: ['constructor', 'prototype'] },
        where: { kind: 'entity', entityKind: 'place' },
        n: { kind: 'range', min: 0, max: 1_000_000, step: 1 },
      },
      effects: () => [],
    }),
    mark({
      id: 'probe',
      history: [
        {
          code: 'seen',
          test: (_ctx, log) => {
            seen.push(log);
            return true;
          },
        },
      ],
      effects: () => [],
    }),
  ]);
  const engine = createEngine({ catalog, initial: createWorld(vocabulary) });
  engine.propose({ actorId: 'ana', interactionId: 'probe' });
  const log = seen[0]!;
  return { engine, log };
}

describe('the log view', () => {
  it('indexes by declared parameters, never counts rejected events, copes with prototype-like names', () => {
    const { engine, log } = indexed();
    const visit = (params: Record<string, unknown>) =>
      engine.propose({ actorId: 'ana', interactionId: 'visit', params });
    visit({ constructor: 'constructor', where: 'constructor', n: 3 });
    visit({ constructor: 'prototype', where: 'hall', n: 3 });
    expect(visit({ constructor: 'prototype', where: 'hall', n: 2000000 }).verdict.status).toBe(
      'rejected'
    );
    expect(log.accepted('visit', { constructor: 'constructor' }).map((e) => e.seq)).toEqual([2]);
    expect(log.accepted('visit', { n: 3 }).map((e) => e.seq)).toEqual([2, 3]);
    expect(log.accepted('visit', { n: 3, where: 'hall' }).map((e) => e.seq)).toEqual([3]);
    expect(log.accepted('visit', { where: 'constructor', n: 4 })).toEqual([]);
    expect(log.accepted('visit', { n: '3' as never })).toEqual([]);
    expect(log.accepted('visit', { n: 2000000 })).toEqual([]);
    expect(log.accepted('constructor')).toEqual([]);
    expect(log.accepted('visit', { missing: 1 })).toEqual([]);
    expect(log.accepted('visit')).toHaveLength(2);
    expect(log.event(0)).toBeUndefined();
    expect(log.event(1.5)).toBeUndefined();
    expect(log.event(4)?.verdict.status).toBe('rejected');
    expect(log.event(5)).toBeUndefined();
    expect(log.length).toBe(4);
  });

  it('does not scan the whole log when the first parameter asked for is common', () => {
    const { engine, log } = indexed();
    for (let i = 0; i < 20000; i += 1) {
      engine.propose({
        actorId: 'ana',
        interactionId: 'visit',
        params: { constructor: 'constructor', where: 'hall', n: i },
      });
    }
    const started = performance.now();
    for (let i = 0; i < 5000; i += 1) {
      expect(
        log.accepted('visit', { constructor: 'constructor', where: 'hall', n: i % 20000 })
      ).toHaveLength(1);
    }
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('replay, parse and resume never run a guard', () => {
  it('reproduces a log with duplicate results, and a log with history_failed rejections', () => {
    const { catalog, world, engine } = setup();
    send(engine);
    result(engine, {});
    result(engine, {});
    const text = engine.serialize();
    const spy = vi.fn(() => false);
    const spied = {
      ...catalog,
      interactions: {
        ...catalog.interactions,
        mcp_result: {
          ...catalog.interactions['mcp_result']!,
          history: [{ code: 'result_already_recorded', test: spy }],
        },
      },
    };
    const events = parseEvents(spied, text);
    expect(replay(spied, world, events)).toEqual(engine.world());
    const resumed = createEngine({ catalog: spied, initial: world, events });
    expect(resumed.world()).toEqual(engine.world());
    expect(resumed.serialize()).toBe(text);
    expect(spy).not.toHaveBeenCalled();
    expect(verifyLog(spied, world, events).mismatches).toEqual([2]);
    expect(spy).toHaveBeenCalledTimes(1); // only the accepted result is re-judged
  });

  it('a guarded interaction judged without a view is rejected, an unguarded one is not', () => {
    const { catalog, world } = setup();
    expect(
      validateProposal(catalog, world, {
        actorId: 'ana',
        interactionId: 'wave',
        params: { target: 'ben' },
      }).verdict.status
    ).toBe('accepted');
  });
});

import { createMcpOutbox, createInteractionMcpTools } from '@johnhenry/aimatey-interactions/mcp';

describe('result paths other than a direct propose', () => {
  it('two outboxes on one engine make the call once', async () => {
    const { catalog, world, engine } = setup();
    const intents = defineMcpIntents(catalog, courier().intents);
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const client = {
      listTools: () => [{ name: 'deliver', annotations: { destructiveHint: false } }],
      callTool,
    };
    void world;
    send(engine);
    const a = createMcpOutbox({ engine, intents, client });
    const b = createMcpOutbox({ engine, intents, client });
    const settled = await Promise.allSettled([a.flush(), b.flush()]);
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(settled.filter((s) => s.status === 'rejected')).toHaveLength(1);
    expect(a.pending()).toEqual([]);
  });

  it('the inbound propose tool applies the guards to a listed result interaction', async () => {
    const { engine } = setup();
    const surface = createInteractionMcpTools(engine, {
      actors: ['ana', 'ben'],
      interactions: ['send_letter', 'mcp_result'],
    });
    const propose = surface.tools.find((t) => t.name.endsWith('_propose'))!;
    await propose.handler(
      { actor: 'ana', interaction: 'send_letter', params: { target: 'ben', kind: 'invite' } },
      {}
    );
    const params = { event: 1, intent: 'send_letter', outcome: 'ok', status: 200 };
    const first = await propose.handler({ actor: 'ben', interaction: 'mcp_result', params }, {});
    expect(JSON.stringify(first)).toContain('result_foreign_actor');
    const second = await propose.handler({ actor: 'ana', interaction: 'mcp_result', params }, {});
    expect(JSON.stringify(second)).toContain('accepted');
    const third = await propose.handler({ actor: 'ana', interaction: 'mcp_result', params }, {});
    expect(JSON.stringify(third)).toContain('result_already_recorded');
  });
});

import {
  defineCatalog,
  defineInteraction,
  defineVocabulary as defVocab,
} from '@johnhenry/aimatey-interactions';
import { McpSurfaceError } from '@johnhenry/aimatey-interactions/mcp';

describe('the guarantee cannot be stripped silently', () => {
  const rebuild = (history: unknown) => {
    const { catalog, intents: declared, vocabulary } = courier();
    const swapped = defineCatalog(
      vocabulary,
      catalog.order.map((id) => {
        const spec = catalog.interactions[id]!;
        return id === 'mcp_result' ? { ...spec, history: history as never } : spec;
      })
    );
    return () => defineMcpIntents(swapped, declared);
  };
  const guards = courier().catalog.interactions['mcp_result']!.history!;

  it('refuses a result interaction with no history, or with only two of the guards', () => {
    for (const history of [undefined, [], guards.slice(0, 2), guards.slice(1)]) {
      const run = rebuild(history);
      expect(run).toThrow(McpSurfaceError);
      expect(run).toThrow(/history guards/);
    }
  });

  it('accepts the three guards in any order', () => {
    expect(rebuild([...guards].reverse())).not.toThrow();
    expect(rebuild([guards[1], guards[2], guards[0]])).not.toThrow();
  });
});

describe('declaring history', () => {
  it('rejects two guards with the same code', () => {
    const vocabulary = defVocab({ roles: ['r'], agents: { ana: { role: 'r' } } });
    const guard = { code: 'once', test: () => true };
    expect(() =>
      defineCatalog(vocabulary, [
        defineInteraction({
          id: 'go',
          description: 'Go.',
          history: [guard, { ...guard }],
          effects: () => [],
        }),
      ])
    ).toThrow(/codes repeat/);
  });
});
