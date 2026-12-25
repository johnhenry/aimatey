/**
 * A scripted model for a dry run of the `code` arms (`--provider fake`): it
 * solves every task, and searches for its tools first when the prompt does not
 * list them. It checks the wiring and shows the size of the prompts; it says
 * nothing about how a real model does.
 *
 * @module
 */

import type { BackendAdapter, IRChatRequest, IRChatResponse } from '@johnhenry/aimatey-types';
import { TASKS } from './tasks.js';

interface Script {
  readonly searches: readonly string[];
  /** Snippets in order; the output of the last one is the answer. */
  readonly code: readonly string[];
}

const SCRIPTS: Record<string, Script> = {
  't1-single': {
    searches: ['temperature city'],
    code: ["console.log((await tools.get_temperature({ city: 'Boston' })).fahrenheit);"],
  },
  't2-chain': {
    searches: ['find user', 'list orders', 'order total'],
    code: [
      "const { userId } = await tools.find_user({ username: 'alice' });\n" +
        'const { orders } = await tools.list_orders({ userId });\n' +
        'console.log((await tools.get_order_total({ orderId: orders[orders.length - 1] })).total);',
    ],
  },
  't3-fanout': {
    searches: ['population city'],
    code: [
      "const all = await Promise.all(['Oslo', 'Lima', 'Kyiv', 'Hanoi', 'Quito', 'Perth'].map((city) => tools.get_population({ city })));\n" +
        'console.log(all.reduce((sum, r) => sum + r.thousands, 0));',
    ],
  },
  't4-aggregate': {
    searches: ['list transactions'],
    code: [
      "const rows = (await tools.list_transactions({})).filter((r) => r.category === 'travel');\n" +
        'console.log(`count=${rows.length} sum=${rows.reduce((sum, r) => sum + r.amount, 0)}`);',
    ],
  },
  't5-recovery': {
    searches: ['account balance'],
    code: [
      "console.log((await tools.get_balance({ accountId: '1042' })).balance);",
      "console.log((await tools.get_balance({ accountId: 'ACC-1042' })).balance);",
    ],
  },
};

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : (content as { type: string; text?: string }[]).map((part) => part.text ?? '').join('');

function reply(request: IRChatRequest): string {
  const texts = request.messages.map((m) => ({ role: m.role, text: textOf(m.content) }));
  const task = TASKS.find((t) => texts.some((m) => m.role === 'user' && m.text.includes(t.prompt)));
  if (!task) {
    throw new Error('the fake model only knows the benchmark tasks');
  }
  const { searches, code } = SCRIPTS[task.id];
  const system = texts.find((m) => m.role === 'system')?.text ?? '';
  const snippets = system.includes('tools.search')
    ? [`for (const q of ${JSON.stringify(searches)}) console.log(await tools.search(q));`, ...code]
    : code;
  const turn = texts.filter((m) => m.role === 'assistant').length;
  return turn < snippets.length
    ? `\`\`\`js\n${snippets[turn]}\n\`\`\``
    : (texts[texts.length - 1]?.text ?? '');
}

export function fakeBackend(): BackendAdapter {
  return {
    metadata: {
      name: 'fake',
      version: '1.0.0',
      provider: 'Mock',
      capabilities: {
        streaming: false,
        multiModal: false,
        tools: false,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
      },
    },
    fromIR: (request) => request,
    toIR: () => {
      throw new Error('the fake model has no provider format');
    },
    execute: (request: IRChatRequest): Promise<IRChatResponse> =>
      Promise.resolve({
        message: { role: 'assistant', content: reply(request) },
        finishReason: 'stop',
        metadata: request.metadata,
      }),
    executeStream: () => {
      throw new Error('the fake model does not stream');
    },
  };
}
