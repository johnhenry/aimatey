/**
 * #308, last item: the engine itself refuses a duplicate, foreign or
 * dangling `mcp_result`, so its effects never apply.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createEngine,
  defineCatalog,
  getFact,
  parseEvents,
  replay,
  serializeWorld,
  verifyLog,
  type Engine,
  type InteractionSpec,
} from '@johnhenry/aimatey-interactions';
import {
  createMcpOutbox,
  defineMcpIntents,
  mcpOutboxState,
  type McpClientLike,
} from '@johnhenry/aimatey-interactions/mcp';
import { courier } from './interactions-mcp-fixture.js';

const SAFE = [{ name: 'deliver', annotations: { destructiveHint: false } }];
const okClient = (): McpClientLike => ({
  listTools: () => SAFE,
  callTool: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
});

function setup(client: McpClientLike = okClient()) {
  const { catalog, world, intents: declared, vocabulary } = courier();
  const intents = defineMcpIntents(catalog, declared);
  const engine = createEngine({ catalog, initial: world });
  const outbox = createMcpOutbox({ engine, intents, client });
  // The catalog as an older version of the package would have built it:
  // the same interactions, no history guards.
  const legacy = defineCatalog(
    vocabulary,
    catalog.order.map((id) => {
      const { history: _history, ...rest } = catalog.interactions[id] as InteractionSpec;
      return rest;
    })
  );
  return { catalog, legacy, world, engine, outbox, intents, vocabulary };
}

const send = (engine: Engine, actorId = 'ana') =>
  engine.propose({
    actorId,
    interactionId: 'send_letter',
    params: { target: 'ben', kind: 'invite' },
  });

const result = (engine: Engine, params: Record<string, unknown>, actorId = 'ana') =>
  engine.propose({
    actorId,
    interactionId: 'mcp_result',
    params: { event: 1, intent: 'send_letter', outcome: 'ok', status: 200, ...params },
  });

const delivered = (engine: Engine, who = 'ana') =>
  getFact(engine.catalog.vocabulary, engine.world(), 'letters_delivered', who);

describe('mcp_result is recorded once', () => {
  it('a second final result for an event is rejected, with no effects', () => {
    const { engine } = setup();
    send(engine);
    expect(result(engine, {}).verdict.status).toBe('accepted');
    const before = engine.world();
    const again = result(engine, { outcome: 'failed', status: 500 });
    expect(again.verdict).toEqual({
      status: 'rejected',
      reason: 'history_failed',
      detail: 'result_already_recorded',
    });
    expect(again.event.effects).toEqual([]);
    expect(delivered(engine)).toBe(1);
    expect(again.world.facts).toEqual(before.facts);
  });

  it('started, then one final, is the legal sequence; a second started or a started after final is not', () => {
    const { engine } = setup();
    send(engine);
    expect(result(engine, { outcome: 'started', status: 0 }).verdict.status).toBe('accepted');
    expect(result(engine, { outcome: 'started', status: 0 }).verdict).toMatchObject({
      detail: 'result_already_recorded',
    });
    expect(result(engine, { outcome: 'in_doubt', status: 0 }).verdict.status).toBe('accepted');
    expect(result(engine, { outcome: 'started', status: 0 }).verdict).toMatchObject({
      detail: 'result_already_recorded',
    });
    expect(result(engine, { outcome: 'ok' }).verdict).toMatchObject({
      detail: 'result_already_recorded',
    });
  });

  it('a duplicate leaves the delivered count at one, and the outbox state unchanged', async () => {
    const { engine, outbox, intents } = setup();
    send(engine);
    await outbox.flush();
    for (let i = 0; i < 3; i += 1) {
      expect(result(engine, {}).verdict.status).toBe('rejected');
    }
    const state = mcpOutboxState(intents, engine.events());
    expect(state).toMatchObject([{ status: 'done', outcome: 'ok', resultSeq: 3 }]);
    expect(delivered(engine)).toBe(1);
    expect(engine.events().filter((e) => e.verdict.status === 'accepted')).toHaveLength(3);
  });

  it('a result from another actor than the event is rejected, and does not block the real one', () => {
    const { engine } = setup();
    send(engine, 'ana');
    expect(result(engine, {}, 'ben').verdict).toEqual({
      status: 'rejected',
      reason: 'history_failed',
      detail: 'result_foreign_actor',
    });
    expect(result(engine, {}, 'ana').verdict.status).toBe('accepted');
  });

  it('a result for an event that does not exist is rejected', () => {
    const { engine } = setup();
    send(engine);
    for (const event of [2, 3, 999]) {
      expect(result(engine, { event }).verdict).toEqual({
        status: 'rejected',
        reason: 'history_failed',
        detail: 'result_unknown_event',
      });
    }
  });

  it('a result for an event that has no intent, or names the wrong interaction, is rejected', () => {
    const { engine } = setup();
    engine.propose({ actorId: 'ana', interactionId: 'wave', params: { target: 'ben' } });
    expect(result(engine, { event: 1 }).verdict).toMatchObject({ detail: 'result_unknown_event' });
    // A rejected event is no event with an intent.
    const bad = engine.propose({
      actorId: 'ana',
      interactionId: 'send_letter',
      params: { target: 'ana', kind: 'invite' },
    });
    expect(bad.verdict.status).toBe('rejected');
    expect(result(engine, { event: bad.event.seq }).verdict).toMatchObject({
      detail: 'result_unknown_event',
    });
  });

  it('a result cannot point at itself or at a later event', () => {
    const { engine } = setup();
    send(engine);
    // The result would be event 2; event 2 does not exist yet.
    expect(result(engine, { event: 2 }).verdict).toMatchObject({ detail: 'result_unknown_event' });
  });

  it('concurrent flushes commit one final result per event', async () => {
    const { engine, outbox } = setup();
    send(engine);
    send(engine);
    await Promise.all([outbox.flush(), outbox.flush(), outbox.flush()]);
    const finals = engine
      .events()
      .filter(
        (e) =>
          e.verdict.status === 'accepted' &&
          e.interaction === 'mcp_result' &&
          e.params['outcome'] !== 'started'
      );
    expect(finals.map((e) => e.params['event'])).toEqual([1, 2]);
    expect(delivered(engine)).toBe(2);
  });

  it('racing proposals for one event commit one', async () => {
    const { engine } = setup();
    send(engine);
    const racing = await Promise.all([
      Promise.resolve().then(() => result(engine, {})),
      Promise.resolve().then(() => result(engine, {})),
      Promise.resolve().then(() => result(engine, {})),
    ]);
    expect(racing.filter((r) => r.verdict.status === 'accepted')).toHaveLength(1);
    expect(delivered(engine)).toBe(1);
  });

  it('a result that sneaks in while the outbox is working leaves one outcome; the flush says so', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { engine, outbox } = setup({
      listTools: () => SAFE,
      callTool: async () => {
        await gate;
        return { content: [{ type: 'text', text: 'ok' }] };
      },
    });
    send(engine);
    const flushing = outbox.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The outbox has written `started` and is inside the call.
    expect(result(engine, { outcome: 'timed_out', status: 0 }).verdict.status).toBe('accepted');
    release();
    await expect(flushing).rejects.toMatchObject({ code: 'unrecordable' });
    const finals = engine
      .events()
      .filter((e) => e.verdict.status === 'accepted' && e.params['outcome'] === 'timed_out');
    expect(finals).toHaveLength(1);
    expect(delivered(engine)).toBe(0);
  });

  it('the outbox never hits a rejection in normal use (started, retry, in_doubt, blocked)', async () => {
    const calls = vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const { engine, outbox } = setup({ listTools: () => [], callTool: calls });
    send(engine);
    await expect(outbox.flush()).resolves.toMatchObject({
      dispatched: [{ outcome: 'blocked' }],
    });
    await expect(outbox.flush()).resolves.toMatchObject({ dispatched: [] });
  });
});

describe('logs from before the guard', () => {
  function oldLog() {
    const s = setup();
    const old = createEngine({ catalog: s.legacy, initial: s.world });
    send(old);
    result(old, {}); // seq 2
    result(old, { outcome: 'failed', status: 500 }); // 3: duplicate
    result(old, { event: 1 }, 'ben'); // 4: foreign
    result(old, { event: 40 }); // 5: dangling
    return { ...s, old };
  }

  it('resumes and replays to the same world', () => {
    const { catalog, world, old } = oldLog();
    expect(old.events().every((e) => e.verdict.status === 'accepted')).toBe(true);
    const events = parseEvents(catalog, old.serialize());
    expect(serializeWorld(replay(catalog, world, events))).toBe(serializeWorld(old.world()));
    const resumed = createEngine({ catalog, initial: world, events });
    expect(serializeWorld(resumed.world())).toBe(serializeWorld(old.world()));
    // New proposals on a resumed engine are judged by the new rules.
    expect(result(resumed, {}).verdict).toMatchObject({ reason: 'history_failed' });
  });

  it('verifyLog flags exactly the results the new rules would refuse', () => {
    const { catalog, world, old } = oldLog();
    expect(verifyLog(catalog, world, old.events()).mismatches).toEqual([3, 4, 5]);
  });

  it('the outbox still reads such a log the way it always did', () => {
    const { intents, old } = oldLog();
    expect(mcpOutboxState(intents, old.events())).toMatchObject([
      { status: 'done', outcome: 'ok', resultSeq: 2 },
    ]);
  });

  it('a log with a rejected duplicate replays and verifies', () => {
    const { engine, catalog, world } = setup();
    send(engine);
    result(engine, {});
    result(engine, {});
    const events = parseEvents(catalog, engine.serialize());
    expect(serializeWorld(replay(catalog, world, events))).toBe(serializeWorld(engine.world()));
    expect(verifyLog(catalog, world, events).mismatches).toEqual([]);
  });
});
