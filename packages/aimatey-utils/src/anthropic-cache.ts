/**
 * The `cache_control` marks of a request in the format of the Anthropic API.
 *
 * They say up to where the API caches a prompt. The IR carries a mark as the client wrote it:
 * for a content block in `providerMetadata.anthropic.cache_control`, for a tool in
 * `metadata.anthropic.cache_control`, and for the whole request in
 * `parameters.custom.cache_control`. Other providers ignore them there.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 * @module
 */

import type { IRTool, MessageContent } from '@johnhenry/aimatey-types';

/** A mark, for example `{ type: 'ephemeral', ttl: '1h' }`. */
export interface AnthropicCacheControl {
  readonly type: string;
  readonly ttl?: string;
}

interface Marked {
  readonly cache_control?: AnthropicCacheControl | null;
  /** A block that the IR has no type for, see `foreignAnthropicBlockToIR()`. */
  readonly block?: Marked;
}

/** The mark on a content block or a tool of the IR, if any. */
export function anthropicCacheControl(
  marked: MessageContent | IRTool
): AnthropicCacheControl | undefined {
  const { anthropic } = (('type' in marked ? marked.providerMetadata : marked.metadata) ?? {}) as {
    anthropic?: Marked;
  };
  return anthropic?.cache_control ?? anthropic?.block?.cache_control ?? undefined;
}

/** `block` with the mark of the client's block that it was made of. */
export function withAnthropicCacheControl<T extends MessageContent>(
  block: T,
  { cache_control }: Marked
): T {
  return cache_control
    ? {
        ...block,
        providerMetadata: {
          ...block.providerMetadata,
          anthropic: { ...(block.providerMetadata?.anthropic as object), cache_control },
        },
      }
    : block;
}
