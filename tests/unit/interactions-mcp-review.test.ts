/**
 * Review of the MCP surface: cases found by reading the code adversarially.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Server } from '@modelcontextprotocol/server';
import {
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  type Engine,
} from '@johnhenry/aimatey-interactions';
import { createVillageWorld, villageCatalog } from '@johnhenry/aimatey-interactions/fixtures';
import {
  createInteractionMcpHandlers,
  createInteractionMcpTools,
  createMcpOutbox,
  defineMcpIntents,
  defineMcpResultInteraction,
  mcpOutboxState,
  registerInteractionMcp,
  validateSchema,
  type InteractionMcpOptions,
  type McpClientLike,
} from '@johnhenry/aimatey-interactions/mcp';
import { courier } from './interactions-mcp-fixture.js';

const open: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(open.splice(0).map((end) => end.close()));
});

async function connect(options: InteractionMcpOptions) {
  const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
  const surface = createInteractionMcpTools(engine, options);
  const server = new Server(
    { name: 'village', version: '1.0.0' },
    { capabilities: { tools: {}, ...(surface.resources.length > 0 ? { resources: {} } : {}) } }
  );
  registerInteractionMcp(server, surface);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
  await server.connect(serverEnd);
  await client.connect(clientEnd);
  open.push(client, server);
  return { engine, client, surface };
}

describe('real SDK', () => {
  it('error codes and structured output through a real client', async () => {
    const { client } = await connect({ actors: ['wren', 'mira'], observe: 'all' });
    await client.listTools(); // the client now validates structuredContent
    const codes: unknown[] = [];
    await client.callTool({ name: 'nope', arguments: {} }).catch((e) => codes.push(e.code));
    await client.readResource({ uri: 'interactions://nope' }).catch((e) => codes.push(e.code));
    // (The SDK's current wire revision encodes -32002 as -32602.)
    expect(codes).toEqual([-32602, -32602]);
    for (const name of ['available', 'state', 'events', 'param_domains', 'propose']) {
      const args: Record<string, unknown> =
        name === 'events'
          ? {}
          : name === 'propose'
            ? { actor: 'wren', interaction: 'greet', params: { target: 'mira' } }
            : name === 'param_domains'
              ? { actor: 'wren', interaction: 'greet', chosen: {} }
              : { actor: 'wren' };
      const r = await client.callTool({ name: `interactions_${name}`, arguments: args });
      expect(r.isError, name).toBeFalsy();
    }
    // A rejected one, and the log with the null-actor event
    const rej = await client.callTool({
      name: 'interactions_propose',
      arguments: { actor: 'wren', interaction: 'grant_access', params: { target: 'mira' } },
    });
    expect(rej.isError).toBeFalsy();
    const ev = await client.callTool({ name: 'interactions_events', arguments: {} });
    expect(ev.isError).toBeFalsy();
  });
});

describe('schema amplification', () => {
  it('a huge object of bad keys does not produce a huge answer', async () => {
    const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
    const { tools } = createInteractionMcpTools(engine, { actors: ['wren'] });
    const propose = tools.find((t) => t.name === 'interactions_propose')!;
    const params: Record<string, number> = {};
    for (let i = 0; i < 50_000; i += 1) params[`Bad${i}`] = 1;
    const r = await propose.handler({ actor: 'wren', interaction: 'wait', params });
    expect(r.isError).toBe(true);
    const issues = r.structuredContent['issues'] as unknown[];
    expect(issues.length).toBeLessThanOrEqual(100);
    expect(validateSchema(propose.outputSchema, r.structuredContent)).toEqual([]);
  });
});

describe('outbox timeouts', () => {
  const setupOutbox = (client: McpClientLike, timeoutMs?: number, intentTimeout?: number) => {
    const { catalog, world, intents: declared } = courier();
    const intents = defineMcpIntents(catalog, {
      intents: {
        send_letter: {
          ...declared.intents['send_letter']!,
          ...(intentTimeout === undefined ? {} : { timeoutMs: intentTimeout }),
        },
      },
    });
    const engine: Engine = createEngine({ catalog, initial: world });
    engine.propose({
      actorId: 'ana',
      interactionId: 'send_letter',
      params: { target: 'ben', kind: 'invite' },
    });
    const outbox = createMcpOutbox({
      engine,
      intents,
      client,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
    return { engine, outbox };
  };
  const slow = (ms: number): McpClientLike => ({
    listTools: () => [{ name: 'deliver', annotations: { destructiveHint: false } }],
    callTool: () => new Promise((resolve) => setTimeout(() => resolve({ content: [] }), ms)),
  });

  it('a timeout beyond the timer limit is not fired at once', async () => {
    const { outbox } = setupOutbox(slow(30), undefined, 2 ** 31 + 1000);
    const report = await outbox.flush();
    expect(report.dispatched[0]?.outcome).toBe('ok');
  });

  it('an outbox timeout that is not a positive number is refused', () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => setupOutbox(slow(1), bad)).toThrow(/timeout/i);
    }
  });
});

describe('result recording', () => {
  it('a result recorded by another agent is refused, and an old log that has one ignores it', () => {
    const { catalog, world, intents: declared, vocabulary } = courier();
    const intents = defineMcpIntents(catalog, declared);
    const forged = {
      actorId: 'ben',
      interactionId: 'mcp_result',
      params: { event: 1, intent: 'send_letter', outcome: 'ok', status: 200 },
    };
    const send = {
      actorId: 'ana',
      interactionId: 'send_letter',
      params: { target: 'ben', kind: 'invite' },
    };
    const engine = createEngine({ catalog, initial: world });
    engine.propose(send);
    expect(engine.propose(forged).verdict).toMatchObject({
      status: 'rejected',
      reason: 'history_failed',
    });
    expect(mcpOutboxState(intents, engine.events())[0]?.status).toBe('pending');

    // A log written before the engine could refuse it: the state still ignores it.
    const legacy = defineCatalog(
      vocabulary,
      catalog.order.map((id) => {
        const { history: _history, ...rest } = catalog.interactions[id]!;
        return rest;
      })
    );
    const old = createEngine({ catalog: legacy, initial: world });
    old.propose(send);
    expect(old.propose(forged).verdict.status).toBe('accepted');
    expect(mcpOutboxState(intents, old.events())[0]?.status).toBe('pending');
  });

  it('a numeric field named like an Object.prototype member is recorded', async () => {
    const vocabulary = defineVocabulary({
      roles: ['villager'],
      agents: { ana: { role: 'villager' } },
    });
    const catalog = defineCatalog(vocabulary, [
      defineInteraction({ id: 'ping', description: 'Ping.', effects: () => [] }),
      defineMcpResultInteraction({
        intents: ['ping'],
        numbers: { constructor: { min: 0, max: 5 } },
      }),
    ]);
    const intents = defineMcpIntents(catalog, { intents: { ping: { tool: 'ping' } } });
    const engine = createEngine({ catalog, initial: createWorld(vocabulary) });
    engine.propose({ actorId: 'ana', interactionId: 'ping' });
    const client: McpClientLike = {
      listTools: () => [{ name: 'ping', annotations: { readOnlyHint: true } }],
      callTool: () => Promise.resolve({ content: [] }),
    };
    const outbox = createMcpOutbox({ engine, intents, client });
    const report = await outbox.flush();
    expect(report.dispatched[0]?.outcome).toBe('ok');
  });
});

describe('inbound access control', () => {
  const village = () => createEngine({ catalog: villageCatalog, initial: createVillageWorld() });

  it('no spelling of an actor outside the list reaches any tool', async () => {
    const engine = village();
    const { tools } = createInteractionMcpTools(engine, { actors: ['wren'] });
    const bad = [
      'mira',
      'WREN',
      ' wren',
      'wren ',
      'wren\n',
      'wren\u0000',
      '__proto__',
      'constructor',
      'toString',
      ['wren'],
      { toString: () => 'wren' },
      null,
      7,
      true,
      '',
    ];
    for (const actor of bad) {
      for (const tool of tools) {
        const args =
          tool.name === 'interactions_events'
            ? { actor }
            : { actor, interaction: 'wait', params: {}, chosen: {} };
        const result = await tool.handler(args);
        expect(result.isError, `${tool.name} ${JSON.stringify(actor)}`).toBe(true);
      }
    }
    expect(engine.events()).toHaveLength(0);
  });

  it('prototype-shaped keys never reach the engine as parameters', async () => {
    const engine = village();
    const { tools } = createInteractionMcpTools(engine, { actors: ['wren'] });
    const propose = tools.find((t) => t.name === 'interactions_propose')!;
    const hostile = JSON.parse(
      '{"actor":"wren","interaction":"wait","params":{"__proto__":"x"},"__proto__":{"actor":"mira"}}'
    );
    expect((await propose.handler(hostile)).isError).toBe(true);
    const viaConstructor = await propose.handler({
      actor: 'wren',
      interaction: 'wait',
      params: { constructor: 'x', prototype: 1 },
    });
    // Shaped like ids, so it reaches the engine, which rejects the unknown names.
    expect(viaConstructor.structuredContent).toMatchObject({
      status: 'rejected',
      reason: 'unknown_param',
    });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(JSON.stringify(engine.serialize())).not.toContain('constructor');
  });

  it('observe own: no tool shows another agent state, at any page size', async () => {
    const engine = village();
    engine.propose({ actorId: 'mira', interactionId: 'wait' });
    engine.propose({ actorId: 'tomas', interactionId: 'wait' });
    engine.propose({ actorId: 'wren', interactionId: 'wait' });
    const surface = createInteractionMcpTools(engine, { actors: ['wren'] });
    expect(surface.resources).toEqual([]);
    const events = surface.tools.find((t) => t.name === 'interactions_events')!;
    for (const limit of [1, 2, 500]) {
      let after = 0;
      const seen: unknown[] = [];
      for (let i = 0; i < 10; i += 1) {
        const r = await events.handler({ after, limit });
        const page = r.structuredContent['events'] as Array<{ actor: string | null }>;
        seen.push(...page.map((e) => e.actor));
        if (r.structuredContent['more'] !== true) break;
        after = r.structuredContent['nextAfter'] as number;
      }
      expect(seen).toEqual(['wren']);
    }
    const state = surface.tools.find((t) => t.name === 'interactions_state')!;
    const s = await state.handler({ actor: 'wren' });
    const facts = s.structuredContent['facts'] as Array<{ subject: string }>;
    expect(facts.every((f) => f.subject === 'wren')).toBe(true);
    expect(Object.keys(s.structuredContent['beliefs'] as object).length).toBeGreaterThanOrEqual(0);
  });

  it('read-only leaves no way to write, by name or through the handlers', async () => {
    const engine = village();
    const surface = createInteractionMcpTools(engine, { actors: ['wren'], readOnly: true });
    const handlers = createInteractionMcpHandlers(surface);
    await expect(
      handlers.callTool({
        params: { name: 'interactions_propose', arguments: { actor: 'wren', interaction: 'wait' } },
      })
    ).rejects.toMatchObject({ code: -32602 });
    expect(engine.events()).toHaveLength(0);
  });

  it('a throwing or non-boolean authorize, and an authorize that mutates params, cannot widen a proposal', async () => {
    const engine = village();
    const { tools } = createInteractionMcpTools(engine, {
      actors: ['wren'],
      authorize: (proposal) => {
        (proposal.params as Record<string, unknown>)['sneaky'] = 'x';
        return true;
      },
    });
    const propose = tools.find((t) => t.name === 'interactions_propose')!;
    const r = await propose.handler({ actor: 'wren', interaction: 'wait' });
    // Host code decides; whatever it does, the engine still validates.
    expect(r.structuredContent).toMatchObject({ status: 'rejected', reason: 'unknown_param' });
  });
});

describe('outbox: what a client may answer', () => {
  const run = async (callTool: McpClientLike['callTool']) => {
    const { catalog, world, intents: declared } = courier();
    const intents = defineMcpIntents(catalog, declared);
    const engine = createEngine({ catalog, initial: world });
    engine.propose({
      actorId: 'ana',
      interactionId: 'send_letter',
      params: { target: 'ben', kind: 'invite' },
    });
    const problems: unknown[] = [];
    const outbox = createMcpOutbox({
      engine,
      intents,
      client: {
        listTools: () => [{ name: 'deliver', annotations: { destructiveHint: false } }],
        callTool,
      },
      onProblem: (p) => problems.push(p),
    });
    const report = await outbox.flush();
    return { report, problems, engine };
  };

  it.each([
    ['undefined', () => Promise.resolve(undefined)],
    ['null', () => Promise.resolve(null)],
    ['a string', () => Promise.resolve('Delivered')],
    ['an array', () => Promise.resolve([])],
    ['isError', () => Promise.resolve({ content: [], isError: true })],
    [
      'a sync throw',
      () => {
        throw new Error('boom');
      },
    ],
    ['a rejection', () => Promise.reject(new Error('boom'))],
  ] as const)('%s is recorded as failed', async (_what, callTool) => {
    const { report, engine } = await run(callTool as unknown as McpClientLike['callTool']);
    expect(report.dispatched[0]).toMatchObject({ outcome: 'failed', called: true });
    expect(engine.serialize()).not.toContain('boom');
  });
});
