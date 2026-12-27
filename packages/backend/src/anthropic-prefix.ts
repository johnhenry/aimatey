/**
 * The prefix check of the Anthropic API.
 *
 * Newer models bind each thinking block to what came before it: `system`, `tools` and the
 * earlier messages. When any of it changed, the API answers 400, or lets Claude reason about
 * something that is no longer there. Histories do change on our side: `historyLimit`, a
 * `systemPrompt` function and middleware all do it. So an answer with thinking gets a
 * fingerprint of the request that made it, and thinking whose fingerprint no longer fits is
 * left out, as the API's own `drop_block` setting does. The check is on the finished request:
 * whatever changes a history needs no code of its own for this.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks
 * @module
 */

import type { IRMessage, IRWarning } from '@johnhenry/aimatey-types';
import { createWarning, isAnthropicThinking } from '@johnhenry/aimatey-utils';

interface Block {
  readonly type: string;
}

interface Message<B extends Block> {
  readonly role: string;
  readonly content: string | B[];
}

interface Body<B extends Block> {
  readonly model: string;
  readonly system?: unknown;
  readonly tools?: unknown;
  readonly messages: Array<Message<B>>;
}

/** The models without the check, all older than it. Others are taken to run it. */
const WITHOUT_CHECK =
  /claude-(?:[23]|instant)|claude-[a-z]+-4\b|claude-[a-z]+-5(?:[-@]\d{8}|-latest)?$|mythos-preview/;

/** A hash of 64 bits, two lanes of FNV-1a. It finds changes, and is not for security. */
class Fingerprint {
  private a = 0x811c9dc5;
  private b = 0x9e3779b9;

  /** Add a JSON value. As for the API, the order of keys does not matter. */
  add(value: unknown): void {
    const json = JSON.stringify(value ?? null, (_, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
        : v
    );
    for (let i = 0; i <= json.length; i++) {
      // NaN after the end counts as 0, which JSON never has: it separates the values.
      const code = json.charCodeAt(i);
      this.a = Math.imul(this.a ^ code, 0x01000193);
      this.b = Math.imul(this.b ^ code, 0x5bd1e995);
      this.b ^= this.b >>> 15;
    }
  }

  toString(): string {
    return [this.a, this.b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

/**
 * A block or a tool without `cache_control`, which does not matter for the API. A field of that
 * name inside the input of a tool or its schema is data of the caller, and stays.
 */
function withoutMarks(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutMarks);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const { cache_control: _, ...rest } = value as { cache_control?: unknown; content?: unknown };
  return Array.isArray(rest.content) ? { ...rest, content: withoutMarks(rest.content) } : rest;
}

const blocksOf = <B extends Block>({ content }: Message<B>): Array<B | Block> =>
  typeof content === 'string' ? [{ type: 'text', text: content } as Block] : content;

/** For each message, the fingerprint of all that comes before its last thinking block. */
function fingerprints<B extends Block>(body: Body<B>): Array<string | undefined> {
  const print = new Fingerprint();
  print.add(withoutMarks(body.system));
  print.add(withoutMarks(body.tools));
  return body.messages.map((message) => {
    const blocks = blocksOf(message);
    const last = blocks.findLastIndex(isAnthropicThinking);
    let result: string | undefined;
    blocks.forEach((block, i) => {
      if (i === last) {
        result = print.toString();
      }
      if (!isAnthropicThinking(block)) {
        print.add(message.role);
        print.add(withoutMarks(block));
      }
    });
    return result;
  });
}

/** For each message, a mark of the last thinking block before it; none is `null`. */
function thinkingBefore<B extends Block>({ messages }: Body<B>): Array<string | null> {
  let mark: string | null = null;
  return messages.map((message) => {
    const before = mark;
    const last = blocksOf(message).findLast(isAnthropicThinking);
    if (last) {
      const print = new Fingerprint();
      print.add(last);
      mark = print.toString();
    }
    return before;
  });
}

interface PrefixRecord {
  /** The fingerprint of all before the thinking. */
  readonly prefix?: string;
  /** The thinking before it, which the API wants to be there, or all before to be left out. */
  readonly previous?: string | null;
}

const recordOf = (message: IRMessage): PrefixRecord =>
  (message.metadata?.anthropic as PrefixRecord | undefined) ?? {};

/** Add the fingerprint to an answer. `converted` is how it will be in the next request. */
export function recordPrefix<B extends Block>(
  answer: IRMessage,
  converted: Message<B>,
  body: Body<B>
): IRMessage {
  if (!blocksOf(converted).some(isAnthropicThinking)) {
    return answer;
  }
  const whole = { ...body, messages: [...body.messages, converted] };
  const record: PrefixRecord = {
    prefix: fingerprints(whole).at(-1),
    previous: thinkingBefore(whole).at(-1),
  };
  return {
    ...answer,
    metadata: {
      ...answer.metadata,
      anthropic: { ...(answer.metadata?.anthropic as object), ...record },
    },
  };
}

/**
 * The messages of `body` without the thinking that the API would refuse. `history` is what they
 * were made of.
 *
 * Thinking without a fingerprint comes from a client that keeps its own history. It is sent as
 * it is, except before a later system message: that one moves to `system`, which is our change.
 */
export function withoutStaleThinking<B extends Block>(
  body: Body<B>,
  history: readonly IRMessage[]
): Array<Message<B>> {
  if (WITHOUT_CHECK.test(body.model)) {
    return body.messages;
  }
  const answers = history.flatMap((message, i) =>
    message.role === 'assistant'
      ? [
          {
            ...recordOf(message),
            systemFollows: history.slice(i + 1).some(({ role }) => role === 'system'),
          },
        ]
      : []
  );
  if (!answers.some(({ prefix, systemFollows }) => prefix !== undefined || systemFollows)) {
    return body.messages;
  }

  let next = 0;
  const now = fingerprints(body);
  const answerOf = body.messages.map(({ role }) =>
    role === 'assistant' ? answers[next++] : undefined
  );
  const stale = answerOf.map((answer, i) => {
    return (
      now[i] !== undefined &&
      answer !== undefined &&
      (answer.prefix === undefined ? answer.systemFollows : answer.prefix !== now[i])
    );
  });
  // Each block is bound to the thinking block before it too, so none in between may be missing.
  // Where one is, for example as the caller did not keep the metadata of an answer, all before
  // the gap goes.
  const before = thinkingBefore(body);
  const afterGap = answerOf.map(
    (answer, i) =>
      now[i] !== undefined && answer?.previous !== undefined && answer.previous !== before[i]
  );
  const last = Math.max(stale.lastIndexOf(true), afterGap.lastIndexOf(true) - 1);
  return body.messages.flatMap((message, i) => {
    if (i > last || now[i] === undefined) {
      return [message];
    }
    const content = (message.content as B[]).filter((block) => !isAnthropicThinking(block));
    // The API refuses a message with nothing in it.
    return content.length > 0 ? [{ ...message, content }] : [];
  });
}

/** For the answers whose thinking `withoutStaleThinking()` left out. */
export const droppedThinkingWarning = (dropped: number, source: string): IRWarning =>
  createWarning(
    'content-redacted',
    `The thinking of ${dropped} earlier answer(s) was not sent: the system prompt, the tools or the messages before it changed since, and the API refuses it then`,
    { severity: 'info', field: 'messages', source }
  );

/** How many answers have thinking. */
export const countThinking = <B extends Block>(messages: ReadonlyArray<Message<B>>): number =>
  messages.filter((message) => blocksOf(message).some(isAnthropicThinking)).length;
