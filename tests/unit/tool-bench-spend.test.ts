/**
 * Spend guard of the tool-protocol benchmark (#253): it must stop before the
 * cap, whatever the backend does.
 */

import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BackendAdapter, IRChatRequest, IRChatResponse } from '@johnhenry/aimatey-types';
import {
  SpendGuard,
  guardBackend,
  maxPromptTokens,
  type Ledger,
} from '../../examples/tools/bench/spend';

const price = { inputPer1M: 1, outputPer1M: 10 };
const request = (text = 'hi'): IRChatRequest => ({
  messages: [{ role: 'user', content: text }],
  metadata: { requestId: 'r', timestamp: 1, provenance: {} },
});
const reply = (usage?: [number, number]): IRChatResponse =>
  ({
    message: { role: 'assistant', content: 'ok' },
    finishReason: 'stop',
    metadata: { requestId: 'r', timestamp: 1, provenance: {} },
    ...(usage && {
      usage: { promptTokens: usage[0], completionTokens: usage[1], totalTokens: usage[0] + usage[1] },
    }),
  }) as IRChatResponse;
const file = (): string => join(mkdtempSync(join(tmpdir(), 'spend-')), 'ledger.json');
const read = (f: string): Ledger => JSON.parse(readFileSync(f, 'utf8')) as Ledger;

/** What one call of `request()` is booked at with 100 output tokens. */
const booking = (maxPromptTokens(request()) * 1 + 100 * 10) / 1e6;

describe('SpendGuard', () => {
  it('replaces the booking with the reported usage', async () => {
    const guard = new SpendGuard({ capUsd: 1, price, maxOutputTokens: 100 });
    const costs: number[] = [];
    await guard.call(request(), () => Promise.resolve(reply([20, 5])), (c) => costs.push(c));
    expect(guard.ledger).toMatchObject({ calls: 1, unsettledCalls: 0, promptTokens: 20, completionTokens: 5 });
    expect(guard.ledger.spentUsd).toBeCloseTo(70e-6, 12);
    expect(guard.ledger.settledUsd).toBeCloseTo(70e-6, 12);
    expect(costs).toEqual([70e-6]);
  });

  it('sends the output limit it booked with', async () => {
    const guard = new SpendGuard({ capUsd: 1, price, maxOutputTokens: 100 });
    let seen: IRChatRequest | undefined;
    await guard.call({ ...request(), parameters: { temperature: 0.3, maxTokens: 9999 } }, (r) => {
      seen = r;
      return Promise.resolve(reply([1, 1]));
    });
    expect(seen?.parameters).toEqual({ temperature: 0.3, maxTokens: 100 });
  });

  it('refuses a call that could pass the cap, without calling the backend, and stays stopped', async () => {
    const guard = new SpendGuard({ capUsd: booking * 1.5, price, maxOutputTokens: 100 });
    let calls = 0;
    const execute = (): Promise<IRChatResponse> => {
      calls += 1;
      return Promise.resolve(reply()); // no usage: the booking stays
    };
    await guard.call(request(), execute);
    await expect(guard.call(request(), execute)).rejects.toThrow(/spend cap/);
    expect(guard.tripped).toBe(true);
    await expect(guard.call(request(''), execute)).rejects.toThrow(/spend cap/);
    expect(calls).toBe(1);
    expect(guard.ledger.spentUsd).toBeLessThanOrEqual(booking * 1.5);
  });

  it('keeps the booking of a call that fails or reports no usage', async () => {
    const guard = new SpendGuard({ capUsd: 1, price, maxOutputTokens: 100 });
    await expect(guard.call(request(), () => Promise.reject(new Error('cut')))).rejects.toThrow('cut');
    await guard.call(request(), () => Promise.resolve(reply()));
    expect(guard.ledger.spentUsd).toBeCloseTo(2 * booking, 12);
    expect(guard.ledger).toMatchObject({ calls: 2, unsettledCalls: 2, settledUsd: 0 });
  });

  it('counts concurrent calls against the cap before any of them returns', async () => {
    const guard = new SpendGuard({ capUsd: booking * 2.5, price, maxOutputTokens: 100 });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => guard.call(request(), () => Promise.resolve(reply([1, 1]))))
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
  });

  it('writes the booking before the call, and a new guard continues the ledger', async () => {
    const ledgerFile = file();
    const options = { capUsd: booking * 1.5, price, maxOutputTokens: 100, ledgerFile };
    let during = 0;
    await new SpendGuard(options).call(request(), () => {
      during = read(ledgerFile).spentUsd;
      return Promise.resolve(reply());
    });
    expect(during).toBeCloseTo(booking, 12);
    const next = new SpendGuard(options);
    expect(next.ledger.calls).toBe(1);
    await expect(next.call(request(), () => Promise.resolve(reply()))).rejects.toThrow(/spend cap/);
  });

  it('refuses to start on a damaged ledger or without a real cap', () => {
    const ledgerFile = file();
    writeFileSync(ledgerFile, '{"calls": 3}');
    expect(() => new SpendGuard({ capUsd: 1, price, maxOutputTokens: 1, ledgerFile })).toThrow(/spentUsd/);
    for (const capUsd of [0, -1, NaN, Infinity]) {
      expect(() => new SpendGuard({ capUsd, price, maxOutputTokens: 1 })).toThrow(/positive cap/);
    }
  });

  it('bounds prompt tokens by bytes, not characters', () => {
    const text = '\u{1F600}'.repeat(1000);
    expect(maxPromptTokens(request(text))).toBeGreaterThan(4000);
  });
});

describe('guardBackend', () => {
  it('guards execute, refuses streaming and passes the rest through', async () => {
    const backend = {
      metadata: { name: 'fake' },
      execute: () => Promise.resolve(reply([1, 1])),
      executeStream: () => undefined,
    } as unknown as BackendAdapter;
    const guard = new SpendGuard({ capUsd: 1, price, maxOutputTokens: 100 });
    let cost = 0;
    const guarded = guardBackend(backend, guard, (usd) => (cost += usd));
    await guarded.execute(request());
    expect(guard.ledger.calls).toBe(1);
    expect(cost).toBeCloseTo(11e-6, 12);
    expect(() => guarded.executeStream(request())).toThrow(/not covered/);
    expect(guarded.metadata.name).toBe('fake');
  });
});
