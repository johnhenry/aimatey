/**
 * Spend guard for hosted models. Before each model call it books the most the
 * call can cost and refuses the call when that could pass the cap; afterwards
 * it replaces the booking with the cost of the reported usage. A call that
 * fails, is cut off or reports no usage keeps its full booking.
 *
 * The state is written to a ledger file before and after every call, so a
 * killed or resumed benchmark keeps counting from what was already spent.
 *
 * @module
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BackendAdapter, IRChatRequest, IRChatResponse } from '@johnhenry/aimatey-types';

export interface Price {
  readonly inputPer1M: number;
  readonly outputPer1M: number;
}

export interface Ledger {
  /** Booked so far: reported usage at list price, plus the bookings of `unsettledCalls`. */
  spentUsd: number;
  /** The part of `spentUsd` that comes from reported usage. */
  settledUsd: number;
  calls: number;
  /** Calls that failed or reported no usage, so their full booking still counts. */
  unsettledCalls: number;
  promptTokens: number;
  completionTokens: number;
}

const emptyLedger = (): Ledger => ({
  spentUsd: 0,
  settledUsd: 0,
  calls: 0,
  unsettledCalls: 0,
  promptTokens: 0,
  completionTokens: 0,
});

export interface SpendGuardOptions {
  readonly capUsd: number;
  readonly price: Price;
  /** Sent with every request as `maxTokens`; bounds the output side of a booking. */
  readonly maxOutputTokens: number;
  /** Where to keep the ledger. An existing file is continued. */
  readonly ledgerFile?: string;
}

const positive = (n: number): boolean => Number.isFinite(n) && n > 0;

/** Tokens a request can be at most: a token is at least one UTF-8 byte, plus room for the provider's framing. */
export function maxPromptTokens(request: Pick<IRChatRequest, 'messages' | 'tools'>): number {
  const bytes = Buffer.byteLength(JSON.stringify({ m: request.messages, t: request.tools ?? [] }), 'utf8');
  return bytes + 500;
}

export class SpendGuard {
  /** Set once a call was refused. Later calls are refused too. */
  tripped = false;
  readonly ledger: Ledger;

  constructor(readonly options: SpendGuardOptions) {
    const { capUsd, price, maxOutputTokens, ledgerFile } = options;
    if (!positive(capUsd) || !positive(price.inputPer1M) || !positive(price.outputPer1M) || !positive(maxOutputTokens)) {
      throw new Error('the spend guard needs a positive cap, price and output limit');
    }
    this.ledger = emptyLedger();
    if (ledgerFile && existsSync(ledgerFile)) {
      const saved = JSON.parse(readFileSync(ledgerFile, 'utf8')) as Partial<Ledger>;
      for (const key of Object.keys(this.ledger) as (keyof Ledger)[]) {
        const value = saved[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          throw new Error(`spend ledger ${ledgerFile} has no valid '${key}'; not spending on top of an unknown amount`);
        }
        this.ledger[key] = value;
      }
    }
  }

  private cost(promptTokens: number, completionTokens: number): number {
    const { inputPer1M, outputPer1M } = this.options.price;
    return (promptTokens * inputPer1M + completionTokens * outputPer1M) / 1e6;
  }

  private save(): void {
    const file = this.options.ledgerFile;
    if (!file) {
      return;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(this.ledger, null, 2) + '\n');
    renameSync(`${file}.tmp`, file);
  }

  /** Run one model call under the cap. `onCost` gets what the call was booked at in the end. */
  async call(
    request: IRChatRequest,
    execute: (request: IRChatRequest) => Promise<IRChatResponse>,
    onCost?: (usd: number) => void
  ): Promise<IRChatResponse> {
    const { capUsd, maxOutputTokens } = this.options;
    const booking = this.cost(maxPromptTokens(request), maxOutputTokens);
    if (this.tripped || this.ledger.spentUsd + booking > capUsd) {
      this.tripped = true;
      throw new Error(
        `spend cap: $${this.ledger.spentUsd.toFixed(4)} booked, the next call could cost $${booking.toFixed(4)}, cap $${capUsd}`
      );
    }
    this.ledger.spentUsd += booking;
    this.ledger.calls += 1;
    this.ledger.unsettledCalls += 1;
    this.save();

    let final = booking;
    try {
      const response = await execute({
        ...request,
        parameters: { ...request.parameters, maxTokens: maxOutputTokens },
      });
      const usage = response.usage;
      if (usage && usage.promptTokens > 0) {
        final = this.cost(usage.promptTokens, usage.completionTokens);
        this.ledger.spentUsd += final - booking;
        this.ledger.settledUsd += final;
        this.ledger.unsettledCalls -= 1;
        this.ledger.promptTokens += usage.promptTokens;
        this.ledger.completionTokens += usage.completionTokens;
        this.save();
      }
      return response;
    } finally {
      onCost?.(final);
    }
  }
}

/** Put every model call of a backend behind the guard. Streaming is refused: the guard cannot settle it. */
export function guardBackend(backend: BackendAdapter, guard: SpendGuard, onCost?: (usd: number) => void): BackendAdapter {
  return new Proxy(backend, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return (request: IRChatRequest, ...rest: unknown[]): Promise<IRChatResponse> =>
          guard.call(
            request,
            (r) => (target.execute as (...a: unknown[]) => Promise<IRChatResponse>)(r, ...rest),
            onCost
          );
      }
      if (prop === 'executeStream') {
        return () => {
          throw new Error('streaming is not covered by the spend guard');
        };
      }
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}
