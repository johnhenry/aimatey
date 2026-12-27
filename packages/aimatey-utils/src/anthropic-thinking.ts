/**
 * Claude's thinking in a conversation.
 *
 * The API wants the `thinking` and `redacted_thinking` blocks of an answer back unchanged and
 * in their places, above all with the result of a tool. Only Claude can read them, so the IR
 * carries them as they are in `IRMessage.metadata`, not as content: every other adapter
 * ignores them there.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/thinking/reference/blocks
 * @module
 */

import type { IRMessage } from '@johnhenry/aimatey-types';

/** A block of thinking, as the API sent it. */
export interface AnthropicThinkingBlock {
  readonly type: 'thinking' | 'redacted_thinking';
  readonly [field: string]: unknown;
}

/** A block of thinking and its position among all blocks of the message. */
interface PlacedThinking {
  readonly index: number;
  readonly block: AnthropicThinkingBlock;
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
  content: readonly T[]
): {
  blocks: Array<Exclude<T, AnthropicThinkingBlock>>;
  metadata: { anthropic: { thinking: PlacedThinking[] } } | undefined;
} {
  const blocks: Array<Exclude<T, AnthropicThinkingBlock>> = [];
  const thinking: PlacedThinking[] = [];
  content.forEach((block, index) => {
    if (isAnthropicThinking(block)) {
      thinking.push({ index, block });
    } else {
      blocks.push(block as Exclude<T, AnthropicThinkingBlock>);
    }
  });
  return { blocks, metadata: thinking.length > 0 ? { anthropic: { thinking } } : undefined };
}

/**
 * Put the thinking of `message` back between its other blocks, which `blocks` has. A lone empty
 * text is left out: it stands for an answer with nothing but thinking.
 */
export function restoreAnthropicThinking<T extends { readonly type: string }>(
  message: IRMessage,
  blocks: readonly T[]
): Array<T | AnthropicThinkingBlock> {
  const restored: Array<T | AnthropicThinkingBlock> = [...blocks];
  const anthropic = message.metadata?.anthropic as { thinking?: unknown } | undefined;
  // The API refuses thinking in a user message.
  if (message.role === 'assistant' && Array.isArray(anthropic?.thinking)) {
    // A stored history can have anything here
    const thinking = (anthropic.thinking as Array<PlacedThinking | null | undefined>).filter(
      (placed): placed is PlacedThinking => isAnthropicThinking(placed?.block)
    );
    if (thinking.length === 0) {
      return restored;
    }
    if (restored.length === 1 && (restored[0] as { text?: unknown }).text === '') {
      restored.pop();
    }
    for (const placed of thinking) {
      restored.splice(placed.index, 0, placed.block);
    }
  }
  return restored;
}
