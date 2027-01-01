/**
 * The thinking of a Mistral model in a conversation.
 *
 * Mistral advises to send an answer back with its thinking; without it, the quality drops. The
 * thinking is not part of the answer for anybody else, so the message keeps the chunks that the
 * API sent in `metadata.mistral`, where other adapters ignore them. They have the old text too,
 * so they are sent back only if nothing changed: neither the answer nor anything before it. A
 * fingerprint of both tells, as for Claude (`anthropic-prefix.ts`).
 *
 * @see https://docs.mistral.ai/inference/conversations/reasoning
 * @module
 */

import type { IRMessage, IRWarning } from '@johnhenry/aimatey-types';
import { createWarning } from '@johnhenry/aimatey-utils';
import { Fingerprint } from './fingerprint.js';

/** A part of the `content` of a message: `text`, or `thinking` with a list of parts of its own. */
export interface MistralContentChunk {
  readonly type: string;
  readonly text?: string;
  readonly thinking?: readonly MistralContentChunk[];
  readonly [field: string]: unknown;
}

/** What `metadata.mistral` of an answer has. */
interface ThinkingRecord {
  /** The `content` of the answer, as the API sent it. */
  readonly content: readonly MistralContentChunk[];
  /** The fingerprint of the conversation up to this answer, without any thinking. */
  readonly fingerprint: string;
}

/** The parts of a request that an answer depends on. */
interface Conversation {
  readonly model: string;
  readonly tools?: unknown;
  /** Without thinking */
  readonly messages: readonly object[];
}

const isChunk = (chunk: unknown): chunk is MistralContentChunk =>
  typeof (chunk as { type?: unknown } | null)?.type === 'string';

const hasThinking = (content: unknown): content is MistralContentChunk[] =>
  Array.isArray(content) && content.every(isChunk) && content.some((c) => c.type === 'thinking');

/** Add the `content` of a delta to the chunks so far. Text goes on in the chunk before it. */
export function addContent(chunks: MistralContentChunk[], content: unknown): void {
  const added =
    typeof content === 'string'
      ? content && [{ type: 'text', text: content }]
      : Array.isArray(content) && content.filter(isChunk);
  for (const chunk of added || []) {
    const last = chunks.at(-1);
    if (last?.type !== chunk.type || (chunk.type !== 'text' && chunk.type !== 'thinking')) {
      chunks.push(chunk);
    } else if (chunk.type === 'text') {
      chunks[chunks.length - 1] = { ...last, text: `${last.text ?? ''}${chunk.text ?? ''}` };
    } else {
      const thinking = [...(last.thinking ?? [])];
      addContent(thinking, chunk.thinking);
      chunks[chunks.length - 1] = { ...last, ...chunk, thinking };
    }
  }
}

/** For each message, the fingerprint of the conversation up to its end. */
function fingerprints({ model, tools, messages }: Conversation): string[] {
  const print = new Fingerprint();
  print.add(model);
  print.add(tools);
  return messages.map((message) => {
    print.add(message);
    return print.toString();
  });
}

/** `answer` with its thinking, if `content` has some. The conversation ends with the answer. */
export function keepThinking(
  answer: IRMessage,
  content: unknown,
  conversation: Conversation
): IRMessage {
  if (!hasThinking(content)) {
    return answer;
  }
  const mistral: ThinkingRecord = { content, fingerprint: fingerprints(conversation).at(-1)! };
  return { ...answer, metadata: { ...answer.metadata, mistral } };
}

/**
 * The messages of `conversation`, with the thinking of each answer that still fits, and how many
 * answers have some that does not. `sources` are the messages that they were made of.
 */
export function restoreThinking<M extends object>(
  conversation: Omit<Conversation, 'messages'> & { readonly messages: readonly M[] },
  sources: readonly IRMessage[]
): { messages: Array<M | (M & { content: MistralContentChunk[] })>; dropped: number } {
  // A stored history can have anything here
  const records = sources.map(({ role, metadata }) => {
    const record = metadata?.mistral as Partial<ThinkingRecord> | null | undefined;
    return role === 'assistant' && hasThinking(record?.content) ? record : undefined;
  });
  if (!records.some(Boolean)) {
    return { messages: [...conversation.messages], dropped: 0 };
  }
  const now = fingerprints(conversation);
  let dropped = 0;
  const messages = conversation.messages.map((message, i) => {
    const { content, fingerprint } = records[i] ?? {};
    if (!content) {
      return message;
    }
    // With nothing but thinking, as an answer that was cut off, the API might refuse each later turn
    const isWhole =
      content.some(({ type, text }) => type !== 'thinking' && (type !== 'text' || !!text)) ||
      !!(message as { tool_calls?: unknown[] }).tool_calls?.length;
    if (!isWhole || fingerprint !== now[i]) {
      dropped++;
      return message;
    }
    return { ...message, content: [...content] };
  });
  return { messages, dropped };
}

/** For the answers whose thinking `restoreThinking()` left out. */
export const thinkingLeftOut = (dropped: number, source: string): IRWarning =>
  createWarning(
    'content-redacted',
    `The thinking of ${dropped} earlier answer(s) was not sent: the answer, the model, the system prompt, the tools or the messages before it changed since, or the answer has nothing but thinking`,
    { severity: 'info', field: 'messages', source }
  );

/**
 * What each model takes for the `reasoning_effort` values of OpenAI: the nearest that it has.
 * A model that is not here gets none, as it may refuse the field.
 */
const ON_OFF = { none: 'none', minimal: 'none', low: 'none', medium: 'high', high: 'high' };
const LEVELS = { none: 'low', minimal: 'low', low: 'low', medium: 'medium', high: 'high' };
const GLM = { none: 'low', minimal: 'low', low: 'low', medium: 'high', high: 'high' };
const EFFORTS = new Map<string, Readonly<Record<string, string>>>([
  ['mistral-large-4-0', { ...LEVELS, xhigh: 'high', max: 'high' }],
  ['mistral-medium-3-5', { ...ON_OFF, xhigh: 'high', max: 'high' }],
  ['mistral-small-2603', { ...ON_OFF, xhigh: 'high', max: 'high' }],
  ['zai-glm-5-3', { ...GLM, xhigh: 'max', max: 'max' }],
  ['zai-glm-5-3-flash', { ...GLM, xhigh: 'max', max: 'max' }],
]);

/** The `reasoning_effort` for `model` that is nearest to what an OpenAI client asked for. */
export function effortFor(model: string, asked: unknown): string | undefined {
  const efforts = EFFORTS.get(model);
  return efforts && typeof asked === 'string' && Object.hasOwn(efforts, asked)
    ? efforts[asked]
    : undefined;
}
