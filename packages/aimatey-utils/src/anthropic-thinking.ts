/**
 * Claude's thinking in a conversation, and the tools that Anthropic runs in an answer.
 *
 * The API wants the `thinking` and `redacted_thinking` blocks of an answer back unchanged and
 * in their places, above all with the result of a tool. Only Claude can read them, so the IR
 * carries them as they are in `IRMessage.metadata`, not as content: every other adapter
 * ignores them there. The calls and results of tools that Anthropic runs, such as web search, are
 * carried in the same way in an answer, so that nobody takes them for a part of its text.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/thinking/reference/blocks
 * @module
 */

import type { IRMessage } from '@johnhenry/aimatey-types';
import { type AnthropicServerToolBlock, isAnthropicServerToolBlock } from './anthropic-content.js';

/** A block of thinking, as the API sent it. */
export interface AnthropicThinkingBlock {
  readonly type: 'thinking' | 'redacted_thinking';
  readonly [field: string]: unknown;
}

/** A block and its position among all blocks of the message. */
interface Placed<B> {
  readonly index: number;
  readonly block: B;
}

/** `serverTools`: whether the calls and results of tools that Anthropic runs are meant too. */
interface AnthropicBlockOptions {
  readonly serverTools?: boolean;
}

export function isAnthropicThinking(
  block: { readonly type: string } | null | undefined
): block is AnthropicThinkingBlock {
  return block?.type === 'thinking' || block?.type === 'redacted_thinking';
}

/**
 * Separate the thinking of an assistant message from its other blocks. `metadata` is for
 * `IRMessage.metadata`, and `undefined` without thinking.
 */
export function takeAnthropicThinking<T extends { readonly type: string }>(
  content: readonly T[],
  options?: AnthropicBlockOptions
): {
  blocks: Array<Exclude<T, AnthropicThinkingBlock>>;
  metadata:
    | {
        anthropic: {
          thinking?: Array<Placed<AnthropicThinkingBlock>>;
          serverTools?: Array<Placed<AnthropicServerToolBlock>>;
        };
      }
    | undefined;
} {
  const blocks: Array<Exclude<T, AnthropicThinkingBlock>> = [];
  const thinking: Array<Placed<AnthropicThinkingBlock>> = [];
  const serverTools: Array<Placed<AnthropicServerToolBlock>> = [];
  content.forEach((block, index) => {
    if (isAnthropicThinking(block)) {
      thinking.push({ index, block });
    } else if (options?.serverTools && isAnthropicServerToolBlock(block)) {
      serverTools.push({ index, block });
    } else {
      blocks.push(block as Exclude<T, AnthropicThinkingBlock>);
    }
  });
  const anthropic = {
    ...(thinking.length > 0 && { thinking }),
    ...(serverTools.length > 0 && { serverTools }),
  };
  return { blocks, metadata: Object.keys(anthropic).length > 0 ? { anthropic } : undefined };
}

/**
 * Put the thinking of `message` back between its other blocks, which `blocks` has. A lone empty
 * text is left out: it stands for an answer with nothing but thinking.
 */
export function restoreAnthropicThinking<T extends { readonly type: string }>(
  message: IRMessage,
  blocks: readonly T[],
  options: { readonly serverTools: true }
): Array<T | AnthropicThinkingBlock | AnthropicServerToolBlock>;
export function restoreAnthropicThinking<T extends { readonly type: string }>(
  message: IRMessage,
  blocks: readonly T[],
  options?: AnthropicBlockOptions
): Array<T | AnthropicThinkingBlock>;
export function restoreAnthropicThinking<T extends { readonly type: string }>(
  message: IRMessage,
  blocks: readonly T[],
  options?: AnthropicBlockOptions
): Array<T | AnthropicThinkingBlock | AnthropicServerToolBlock> {
  type Own = AnthropicThinkingBlock | AnthropicServerToolBlock;
  const { thinking, serverTools } = (message.metadata?.anthropic ?? {}) as Record<string, unknown>;
  // A stored history can have anything here
  const placedOf = <B extends Own>(
    list: unknown,
    is: (block: { type: string } | undefined) => block is B
  ): Array<Placed<B>> =>
    Array.isArray(list)
      ? (list as Array<Placed<B> | null | undefined>).filter((placed): placed is Placed<B> =>
          is(placed?.block)
        )
      : [];
  // The API refuses thinking in a user message.
  const own =
    message.role === 'assistant'
      ? [
          ...placedOf(thinking, isAnthropicThinking),
          ...placedOf(serverTools, isAnthropicServerToolBlock),
        ].sort((a, b) => a.index - b.index)
      : [];
  const isWanted = (block: Own): boolean => options?.serverTools || isAnthropicThinking(block);
  if (!own.some(({ block }) => isWanted(block))) {
    return [...blocks];
  }
  const isPlaceholder = blocks.length === 1 && (blocks[0] as { text?: unknown }).text === '';
  const restored: Array<T | Own> = isPlaceholder ? [] : [...blocks];
  // Each index counts all blocks, so those that are not wanted are put there first too
  const unwanted = new Set<T | Own>();
  for (const { index, block } of own) {
    restored.splice(index, 0, block);
    if (!isWanted(block)) {
      unwanted.add(block);
    }
  }
  return restored.filter((block) => !unwanted.has(block));
}
