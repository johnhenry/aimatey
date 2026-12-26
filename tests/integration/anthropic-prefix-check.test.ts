/**
 * Thinking after a change of what came before it (#495). The fake API has the documented rule
 * of the models with "preserved thinking".
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, GenericFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  createConversationHistoryMiddleware,
  createSystemMessageInjector,
  createTransformMiddleware,
} from '@johnhenry/aimatey-middleware';
import type { IRChatRequest, IRMessage, IRTool } from '@johnhenry/aimatey-types';
import { createChat } from '@johnhenry/aimatey-wrapper';

type Block = { type: string; [field: string]: any };
type Body = { model: string; system?: unknown; tools?: unknown; messages: any[]; stream?: boolean };

const isThinking = ({ type }: Block) => type === 'thinking';
const blocksOf = (content: string | Block[]): Block[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : content;

/** What the API recorded in each signature: all before the block, and the thinking before it. */
let made: Map<string, { before: string; previous: string | undefined }>;
/** The bodies of the requests that it accepted. */
let accepted: Body[];
/** The blocks of the next answers. */
let answer: (turn: number) => Block[];

/** Each thinking block of a conversation, with what is before it. */
function thinkingOf({ system, tools, messages }: Body) {
  const seen: unknown[] = [system ?? null, tools ?? null];
  const found: Array<{ signature: string; before: string; previous: string | undefined }> = [];
  for (const { role, content } of messages) {
    for (const block of blocksOf(content)) {
      if (isThinking(block)) {
        const { signature } = block;
        found.push({ signature, before: JSON.stringify(seen), previous: found.at(-1)?.signature });
      } else {
        seen.push([role, block]);
      }
    }
  }
  return found;
}

/** The error of the API, if any. */
function check(body: Body): string | undefined {
  if (body.messages.some(({ content }) => content.length === 0)) {
    return 'messages must have non-empty content';
  }
  // Claude Opus 5 does not run the check
  const blocks = body.model === 'claude-opus-5' ? [] : thinkingOf(body);
  return blocks.some(({ signature, before, previous }, i) => {
    const record = made.get(signature)!;
    // Only the first may miss the thinking before it.
    return record.before !== before || (i > 0 && record.previous !== previous);
  })
    ? 'Invalid `signature` in `thinking` block. The block is bound to a different conversation.'
    : undefined;
}

beforeEach(() => {
  made = new Map();
  accepted = [];
  answer = () => [{ type: 'text', text: 'Yes' }];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => {
    const body = JSON.parse(String(init!.body)) as Body;
    const message = check(body);
    if (message) {
      const error = { type: 'invalid_request_error', message };
      return Promise.resolve(Response.json({ type: 'error', error }, { status: 400 }));
    }
    accepted.push(body);
    const turn = accepted.length;
    const content = answer(turn);
    const signature = `S${turn}`;
    if (!content.some(isThinking)) {
      content.unshift({ type: 'thinking', thinking: '', signature });
    }
    const messages = [...body.messages, { role: 'assistant', content }];
    for (const { signature: s, ...record } of thinkingOf({ ...body, messages })) {
      if (!made.has(s)) made.set(s, record);
    }
    const usage = { input_tokens: 1, output_tokens: 1 };
    const base = { id: 'm', type: 'message', role: 'assistant', model: body.model, usage };
    if (!body.stream) {
      return Promise.resolve(Response.json({ ...base, content, stop_reason: 'end_turn' }));
    }
    const events = [
      { type: 'message_start', message: { ...base, content: [] } },
      ...content.flatMap((block, index) => [
        {
          type: 'content_block_start',
          index,
          content_block: block.type === 'tool_use' ? { ...block, input: {} } : block,
        },
        ...(block.type === 'text'
          ? [
              {
                type: 'content_block_delta',
                index,
                delta: { type: 'text_delta', text: block.text },
              },
            ]
          : []),
        { type: 'content_block_stop', index },
      ]),
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
      { type: 'message_stop' },
    ];
    return Promise.resolve(
      new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))
    );
  });
});
afterEach(() => void vi.restoreAllMocks());

const backend = () => new AnthropicBackendAdapter({ apiKey: 'k' });
const defaultParameters = { model: 'claude-opus-5-6' };
const tools: IRTool[] = [
  { name: 'time', description: 'The time', parameters: { type: 'object', properties: {} } },
];
/** The signatures in the last request. */
const kept = () => thinkingOf(accepted.at(-1)!).map(({ signature }) => signature);

describe.each([
  ['send()', false],
  ['stream()', true],
])('createChat() with %s', (_, stream) => {
  const ask = async (chat: ReturnType<typeof createChat>, turns: number) => {
    for (let i = 1; i <= turns; i++) {
      await (stream ? chat.stream(`Q${i}`, { onChunk: () => {} }) : chat.send(`Q${i}`));
    }
  };

  it('keeps all thinking while nothing changes', async () => {
    await ask(createChat({ backend: backend(), defaultParameters, systemPrompt: 'Hi', tools }), 4);
    expect(kept()).toEqual(['S1', 'S2', 'S3']);
  });

  it.each([
    ['the default historyLimit', {}, 53],
    ['historyLimit: 4', { historyLimit: 4 }, 6],
    ['historyLimit: 1', { historyLimit: 1 }, 3],
  ])('goes on after %s', async (_name, limit, turns) => {
    await ask(createChat({ backend: backend(), defaultParameters, ...limit }), turns);
    expect(accepted).toHaveLength(turns);
    expect(kept()).toEqual([]);
  });

  it('goes on after a system prompt that changes, with the thinking after it', async () => {
    let calls = 0;
    const systemPrompt = () => (++calls <= 2 ? 'Monday' : 'Tuesday');
    const chat = createChat({ backend: backend(), defaultParameters, systemPrompt });
    await ask(chat, 3);
    expect(kept()).toEqual([]);
    await ask(chat, 2);
    expect(kept()).toEqual(['S3', 'S4']);
  });
});

it('createChat() with tools and a limit goes on, also in the middle of a round', async () => {
  answer = (turn) =>
    turn % 3
      ? [{ type: 'tool_use', id: `t${turn}`, name: 'time', input: {} }]
      : [{ type: 'text', text: 'Noon' }];
  const chat = createChat({
    backend: backend(),
    defaultParameters,
    tools,
    historyLimit: 7,
    autoExecuteTools: true,
    onToolCall: () => Promise.resolve('noon'),
  });
  for (let i = 0; i < 4; i++) {
    expect((await chat.send('What time is it?')).content).toBe('Noon');
  }
});

describe('backend', () => {
  const request = (messages: IRMessage[], more: Partial<IRChatRequest> = {}): IRChatRequest => ({
    messages,
    parameters: defaultParameters,
    metadata: { requestId: 'r', timestamp: 0 },
    ...more,
  });
  const user = (content: string): IRMessage => ({ role: 'user', content });
  /** A conversation of `turns`, stored as JSON with another order of keys. */
  const talk = async (turns: number, more?: Partial<IRChatRequest>): Promise<IRMessage[]> => {
    const history: IRMessage[] = [];
    for (let i = 1; i <= turns; i++) {
      history.push(user(`Q${i}`));
      history.push((await backend().execute(request(history, more))).message);
    }
    return JSON.parse(JSON.stringify(history), (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse())
        : value
    );
  };

  it('keeps the thinking before a change, and warns about the rest', async () => {
    const history = await talk(3);
    history[4] = user('Edited');
    const { metadata } = await backend().execute(request([...history, user('Q4')]));
    // S3 is after the edit. The API takes no gaps, so what is before it goes too.
    expect(kept()).toEqual([]);
    expect(metadata.warnings).toMatchObject([
      { category: 'content-redacted', message: expect.stringContaining('3 earlier answer(s)') },
    ]);
  });

  it('has no warning when nothing was left out', async () => {
    const history = await talk(2, { tools });
    const { metadata } = await backend().execute(request([...history, user('Q3')], { tools }));
    expect(metadata.warnings).toBeUndefined();
    expect(kept()).toEqual(['S1', 'S2']);
  });

  it('leaves out what is before an answer whose metadata the caller did not keep', async () => {
    const history = await talk(4);
    delete (history[3] as { metadata?: unknown }).metadata;
    const next = request([...history, user('Q5')]);
    const { message } = await backend().execute(next);
    expect(kept()).toEqual(['S3', 'S4']);
    // It stays so
    await backend().execute(request([...next.messages, message, user('Q6')]));
    expect(kept()).toEqual(['S3', 'S4', 'S5']);
  });

  it('leaves it out when the tools change', async () => {
    const history = await talk(2, { tools });
    const changed = [{ ...tools[0]!, description: 'The time of day' }];
    await backend().execute(request([...history, user('Q3')], { tools: changed }));
    expect(kept()).toEqual([]);
  });

  it('notices another text before thinking in the same answer', async () => {
    const thought = (signature: string) => ({ type: 'thinking', thinking: '', signature });
    const text = (value: string) => ({ type: 'text' as const, text: value });
    answer = () => [thought('A'), text('One'), thought('B'), text('Two')];
    const [question, message] = await talk(1);
    answer = () => [text('Yes')];
    await backend().execute(request([question!, message!, user('Q2')]));
    expect(kept()).toEqual(['A', 'B']);
    const edited = { ...message!, content: [text('1'), text('Two')] };
    await backend().execute(request([question!, edited, user('Q2')]));
    expect(kept()).toEqual([]);
  });

  it('leaves out an answer that had nothing else', async () => {
    answer = () => [{ type: 'thinking', thinking: 'Hm', signature: 'A' }];
    const history = await talk(1);
    answer = () => [{ type: 'text', text: 'Yes' }];
    await backend().execute(request([{ role: 'system', content: 'New' }, ...history, user('Q2')]));
    expect(accepted.at(-1)!.messages.map(({ role }) => role)).toEqual(['user', 'user']);
  });

  it('keeps it for a model without the check, which wants it in a round of tools', async () => {
    const parameters = { model: 'claude-opus-5' };
    const history = await talk(2, { parameters });
    await backend().execute(request([...history.slice(1), user('Q3')], { parameters }));
    expect(kept()).toEqual(['S1', 'S2']);
  });
});

describe('middleware', () => {
  it('a history with a limit goes on', async () => {
    const { middleware } = createConversationHistoryMiddleware({ maxHistorySize: 2 });
    const bridge = new Bridge(new GenericFrontendAdapter(), backend()).use(middleware);
    for (let i = 1; i <= 6; i++) {
      await bridge.chat({
        messages: [{ role: 'user', content: `Q${i}` }],
        parameters: defaultParameters,
        metadata: { requestId: `r${i}`, timestamp: 0 },
      });
      if (i === 3) expect(kept()).toEqual(['S1', 'S2']);
    }
    expect(kept()).toEqual([]);
  });

  it('a fixed system message is no change', async () => {
    const bridge = new Bridge(new AnthropicFrontendAdapter(), backend());
    bridge.use(
      createTransformMiddleware({ transformRequest: createSystemMessageInjector('Be brief') })
    );
    const messages: any[] = [];
    for (let i = 1; i <= 3; i++) {
      messages.push({ role: 'user', content: `Q${i}` });
      const { content } = await bridge.chat({ model: 'claude-opus-5-6', max_tokens: 9, messages });
      messages.push({ role: 'assistant', content });
    }
    expect(kept()).toEqual(['S1', 'S2']);
  });
});

describe('an Anthropic client', () => {
  const chat = (messages: any[]) =>
    new Bridge(new AnthropicFrontendAdapter(), backend()).chat({
      model: 'claude-opus-5-6',
      max_tokens: 9,
      messages,
    });
  const user = (content: string) => ({ role: 'user', content });

  it('that changes its own history gets the error of the API', async () => {
    const { content } = await chat([user('Q1')]);
    const reply = { role: 'assistant', content };
    await chat([user('Q1'), reply, user('Q2')]);
    expect(kept()).toEqual(['S1']);
    await expect(chat([user('Other'), reply, user('Q2')])).rejects.toThrow(
      'bound to a different conversation'
    );
  });

  it('may add a system message at the end, which we move', async () => {
    const reply = { role: 'assistant', content: (await chat([user('Q1')])).content };
    const system = { role: 'system', content: 'Plan mode is off' };
    const messages = [user('Q1'), reply, user('Q2'), system];
    const second = { role: 'assistant', content: (await chat(messages)).content };
    expect(kept()).toEqual([]);
    await chat([...messages, second, user('Q3')]);
    expect(kept()).toEqual(['S2']);
  });
});
