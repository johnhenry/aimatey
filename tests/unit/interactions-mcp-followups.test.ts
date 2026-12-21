/**
 * Follow-ups from the review of #305 (issue #308): a failed listing keeps
 * intents pending, `beforeCall`, the opt-in `hideLogLength`, and the error
 * data a resource-not-found carries over the SDK's wire.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Server } from '@modelcontextprotocol/server';
import { createEngine, type Engine } from '@johnhenry/aimatey-interactions';
import { createVillageWorld, villageCatalog } from '@johnhenry/aimatey-interactions/fixtures';
import {
  createInteractionMcpHandlers,
  createInteractionMcpTools,
  createMcpOutbox,
  defineMcpIntents,
  registerInteractionMcp,
  type McpClientLike,
  type McpOutboxOptions,
  type McpOutboxProblem,
} from '@johnhenry/aimatey-interactions/mcp';
import { courier } from './interactions-mcp-fixture.js';

const SAFE = [{ name: 'deliver', annotations: { destructiveHint: false } }];

function setup(client: McpClientLike, options: Partial<McpOutboxOptions> = {}) {
  const { catalog, world, intents: declared } = courier();
  const intents = defineMcpIntents(catalog, {
    intents: { send_letter: declared.intents['send_letter']! },
  });
  const engine = createEngine({ catalog, initial: world });
  const outbox = createMcpOutbox({ engine, intents, client, ...options });
  return { engine, outbox, intents };
}

const send = (engine: Engine) =>
  engine.propose({
    actorId: 'ana',
    interactionId: 'send_letter',
    params: { target: 'ben', kind: 'invite' },
  });

const outcomes = (engine: Engine) =>
  engine
    .events()
    .filter((event) => event.interaction === 'mcp_result')
    .map((event) => `${event.params['event']}:${event.params['outcome']}`);

describe('a failed listTools leaves intents pending', () => {
  function flaky() {
    let up = false;
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const listTools = vi.fn(() => (up ? SAFE : Promise.reject(new Error('unreachable'))));
    const client: McpClientLike = { listTools, callTool };
    return { client, callTool, listTools, bringUp: () => (up = true) };
  }

  it('records nothing, reports it, and the next flush delivers', async () => {
    const { client, callTool, listTools, bringUp } = flaky();
    const problems: McpOutboxProblem[] = [];
    const { engine, outbox } = setup(client, { onProblem: (p) => problems.push(p) });
    send(engine);
    send(engine);

    const first = await outbox.flush();
    expect(first.dispatched).toEqual([]);
    expect(first.deferred).toMatchObject([
      { seq: 1, reason: 'list_tools' },
      { seq: 2, reason: 'list_tools' },
    ]);
    expect(first.remaining).toBe(2);
    // One question to the server, not one per queued intent.
    expect(listTools).toHaveBeenCalledTimes(1);
    expect(problems.map((p) => p.phase)).toEqual(['list_tools', 'list_tools']);
    expect(callTool).not.toHaveBeenCalled();
    expect(engine.events()).toHaveLength(2); // nothing was written
    expect(outbox.pending().map((e) => e.status)).toEqual(['pending', 'pending']);

    bringUp();
    const second = await outbox.flush();
    expect(second.deferred).toEqual([]);
    expect(second.dispatched.map((d) => d.outcome)).toEqual(['ok', 'ok']);
    expect(callTool).toHaveBeenCalledTimes(2);
  });

  it('a tool the server positively does not list is still blocked', async () => {
    const client: McpClientLike = { listTools: () => [], callTool: vi.fn() };
    const { engine, outbox } = setup(client);
    send(engine);
    const report = await outbox.flush();
    expect(report.deferred).toEqual([]);
    expect(report.dispatched).toMatchObject([{ outcome: 'blocked', called: false }]);
    expect(outcomes(engine)).toEqual(['1:blocked']);
  });

  it('a started intent stays started when the listing fails', async () => {
    const { client, bringUp } = flaky();
    const { engine, outbox } = setup(client, { inDoubt: 'retry' });
    send(engine);
    // Simulate a previous host that wrote `started` and died.
    engine.propose({
      actorId: 'ana',
      interactionId: 'mcp_result',
      params: { event: 1, intent: 'send_letter', outcome: 'started', status: 0 },
    });
    const report = await outbox.flush();
    expect(report.deferred).toMatchObject([{ seq: 1, reason: 'list_tools' }]);
    expect(outbox.pending()).toMatchObject([{ status: 'started' }]);
    bringUp();
    expect((await outbox.flush()).dispatched).toMatchObject([{ outcome: 'ok', called: true }]);
  });
});

describe('beforeCall', () => {
  function client() {
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    return { callTool, client: { listTools: () => SAFE, callTool } as McpClientLike };
  }

  it('runs after started is committed and before the call', async () => {
    const { client: c, callTool } = client();
    const seen: Array<{ outcomes: string[]; calls: number; seq: number }> = [];
    const { engine, outbox } = setup(c, {
      beforeCall: async ({ event }) => {
        await Promise.resolve();
        seen.push({
          outcomes: outcomes(engine),
          calls: callTool.mock.calls.length,
          seq: event.seq,
        });
      },
    });
    send(engine);
    await outbox.flush();
    expect(seen).toEqual([{ outcomes: ['1:started'], calls: 0, seq: 1 }]);
    expect(outcomes(engine)).toEqual(['1:started', '1:ok']);
  });

  it('a hook that rejects stops the call and leaves the intent started', async () => {
    const { client: c, callTool } = client();
    const problems: string[] = [];
    const { engine, outbox } = setup(c, {
      beforeCall: () => Promise.reject(new Error('disk full')),
      onProblem: (p) => problems.push(p.phase),
    });
    send(engine);
    const report = await outbox.flush();
    expect(callTool).not.toHaveBeenCalled();
    expect(problems).toEqual(['before_call']);
    expect(report.deferred).toMatchObject([{ seq: 1, reason: 'before_call' }]);
    expect(report.dispatched).toEqual([]);
    expect(outcomes(engine)).toEqual(['1:started']);
    expect(outbox.pending()).toMatchObject([{ status: 'started' }]);
  });

  it('a hook that throws synchronously does the same', async () => {
    const { client: c, callTool } = client();
    const { engine, outbox } = setup(c, {
      beforeCall: () => {
        throw new Error('nope');
      },
    });
    send(engine);
    await outbox.flush();
    expect(callTool).not.toHaveBeenCalled();
    expect(outcomes(engine)).toEqual(['1:started']);
  });

  it('after a failed hook, inDoubt record writes in_doubt and still does not call', async () => {
    const { client: c, callTool } = client();
    let fail = true;
    const { engine, outbox } = setup(c, {
      beforeCall: () => {
        if (fail) {
          throw new Error('nope');
        }
      },
    });
    send(engine);
    await outbox.flush();
    fail = false;
    const report = await outbox.flush();
    expect(report.dispatched).toMatchObject([{ outcome: 'in_doubt', called: false }]);
    expect(callTool).not.toHaveBeenCalled();
  });

  it('after a failed hook, inDoubt retry runs the hook again and then calls', async () => {
    const { client: c, callTool } = client();
    let fail = true;
    const hook = vi.fn(() => {
      if (fail) {
        throw new Error('nope');
      }
    });
    const { engine, outbox } = setup(c, { inDoubt: 'retry', beforeCall: hook });
    send(engine);
    await outbox.flush();
    fail = false;
    const report = await outbox.flush();
    expect(hook).toHaveBeenCalledTimes(2);
    expect(report.dispatched).toMatchObject([{ outcome: 'ok', called: true }]);
    expect(callTool).toHaveBeenCalledTimes(1);
    // Only one started mark: the retry did not write another.
    expect(outcomes(engine)).toEqual(['1:started', '1:ok']);
  });

  it('a signal that fires while the hook runs records aborted without calling', async () => {
    const { client: c, callTool } = client();
    const controller = new AbortController();
    const { engine, outbox } = setup(c, { beforeCall: () => controller.abort() });
    send(engine);
    const report = await outbox.flush({ signal: controller.signal });
    expect(callTool).not.toHaveBeenCalled();
    expect(report.dispatched).toMatchObject([{ outcome: 'aborted', called: false }]);
  });
});

describe('a result for an event that is already resolved is refused by the engine', () => {
  it('it is logged as a rejection and its effects do not apply (see interactions-mcp-once.test.ts)', async () => {
    const { engine, outbox } = setup({
      listTools: () => SAFE,
      callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    });
    send(engine);
    await outbox.flush();
    const before = engine.world().facts;
    const extra = engine.propose({
      actorId: 'ana',
      interactionId: 'mcp_result',
      params: { event: 1, intent: 'send_letter', outcome: 'ok', status: 0 },
    });
    expect(extra.verdict).toMatchObject({ status: 'rejected', reason: 'history_failed' });
    expect(engine.world().facts).toEqual(before);
    expect(outbox.entries()).toMatchObject([{ status: 'done', outcome: 'ok', resultSeq: 3 }]);
  });
});

describe('observe own: hideLogLength', () => {
  function crowded() {
    const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
    // wren, mira, mira, wren, mira, wren: wren owns seq 1, 4, 6.
    for (const actor of ['wren', 'mira', 'mira', 'wren', 'mira', 'wren']) {
      engine.propose({ actorId: actor, interactionId: 'wait' });
    }
    return engine;
  }
  const events = async (options: object, args: object) => {
    const surface = createInteractionMcpTools(crowded(), { actors: ['wren'], ...options });
    const tool = surface.tools.find((t) => t.name === 'interactions_events')!;
    return (await tool.handler(args)).structuredContent as Record<string, unknown>;
  };

  it('by default the hints are exact (unchanged)', async () => {
    expect(await events({}, { limit: 2 })).toMatchObject({ nextAfter: 4, more: true, seq: 6 });
  });

  it('on, there is no seq, the cursor is the last shown event and more looks for a visible one', async () => {
    const first = await events({ hideLogLength: true }, { limit: 2 });
    expect(first).not.toHaveProperty('seq');
    expect((first['events'] as Array<{ seq: number }>).map((e) => e.seq)).toEqual([1, 4]);
    expect(first).toMatchObject({ nextAfter: 4, more: true });

    const last = await events({ hideLogLength: true }, { after: 4, limit: 2 });
    expect((last['events'] as Array<{ seq: number }>).map((e) => e.seq)).toEqual([6]);
    expect(last).toMatchObject({ nextAfter: 6, more: false });
    expect(last).not.toHaveProperty('seq');
  });

  it('more is false when only other agents have events after the page', async () => {
    const engine = crowded();
    engine.propose({ actorId: 'mira', interactionId: 'wait' });
    const surface = createInteractionMcpTools(engine, { actors: ['wren'], hideLogLength: true });
    const tool = surface.tools.find((t) => t.name === 'interactions_events')!;
    const r = (await tool.handler({ after: 4 })).structuredContent;
    expect(r).toMatchObject({ nextAfter: 6, more: false });
  });

  it('an empty page echoes after and never the log length', async () => {
    const r = await events({ hideLogLength: true }, { after: 999 });
    expect(r).toMatchObject({ events: [], nextAfter: 999, more: false });
    expect(r).not.toHaveProperty('seq');
  });

  it('pages through exactly the visible events', async () => {
    const seen: number[] = [];
    let after = 0;
    for (let i = 0; i < 10; i += 1) {
      const r = await events({ hideLogLength: true }, { after, limit: 1 });
      seen.push(...(r['events'] as Array<{ seq: number }>).map((e) => e.seq));
      after = r['nextAfter'] as number;
      if (r['more'] !== true) {
        break;
      }
    }
    expect(seen).toEqual([1, 4, 6]);
  });

  it('is ignored with observe all', async () => {
    expect(await events({ observe: 'all', hideLogLength: true }, { limit: 2 })).toMatchObject({
      seq: 6,
    });
  });
});

describe('resource not found over the real SDK', () => {
  const open: Array<{ close(): Promise<void> }> = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((end) => end.close()));
  });

  it('the handler error carries data.uri, which the SDK client reads as not found', async () => {
    const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
    const surface = createInteractionMcpTools(engine, { actors: [], observe: 'all' });
    const handlers = createInteractionMcpHandlers(surface);
    await expect(
      handlers.readResource({ params: { uri: 'interactions://nope' } })
    ).rejects.toMatchObject({ code: -32002, data: { uri: 'interactions://nope' } });

    const server = new Server(
      { name: 'village', version: '1.0.0' },
      { capabilities: { tools: {}, resources: {} } }
    );
    registerInteractionMcp(server, surface);
    const client = new Client({ name: 'test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    await client.connect(a);
    open.push(client, server);
    const error = await client.readResource({ uri: 'interactions://nope' }).catch((e) => e);
    // The wire code is -32602 (the SDK encodes -32002 that way); the uri is how it is known.
    expect(error.code).toBe(-32602);
    expect(error.data).toEqual({ uri: 'interactions://nope' });
  });
});
