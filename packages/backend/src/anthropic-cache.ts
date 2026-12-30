/**
 * Prompt caching with the marks of the Anthropic API: whether all of them were sent, and the usage.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 * @module
 */

import type { IRChatRequest, IRUsage, IRWarning, MessageContent } from '@johnhenry/aimatey-types';
import { anthropicCacheControl, createWarning, keptAnthropicTools } from '@johnhenry/aimatey-utils';

interface Block {
  readonly type?: string;
  readonly cache_control?: unknown;
  readonly content?: unknown;
}

interface Body {
  readonly cache_control?: unknown;
  readonly system?: string | readonly Block[];
  readonly tools?: readonly object[];
  readonly messages: ReadonlyArray<{ readonly content: string | readonly Block[] }>;
}

const sum = <T>(items: readonly T[] | string | undefined, count: (item: T) => number): number =>
  Array.isArray(items) ? (items as readonly T[]).reduce((n, item) => n + count(item), 0) : 0;

const inIR = (block: MessageContent): number =>
  (anthropicCacheControl(block) ? 1 : 0) +
  (block.type === 'tool_result' ? sum<MessageContent>(block.content, inIR) : 0);

/** How many marks a block has, with those inside the result of a tool. */
export const countBlockMarks = (block: Block): number =>
  (block.cache_control ? 1 : 0) +
  (block.type === 'tool_result' ? sum(block.content as Block[] | undefined, countBlockMarks) : 0);

/** How many marks `request` has. */
export const countRequestMarks = (request: IRChatRequest): number =>
  sum(request.messages, ({ content }) => sum(content, inIR)) +
  sum(request.tools, (tool) => (anthropicCacheControl(tool) ? 1 : 0)) +
  sum(keptAnthropicTools(request), ({ tool }) => countBlockMarks(tool)) +
  (request.parameters?.custom?.cache_control ? 1 : 0);

/** How many marks the request to the API has. */
export const countBodyMarks = ({ messages, tools, system, cache_control }: Body): number =>
  sum(messages, ({ content }) => sum(content, countBlockMarks)) +
  sum(tools, countBlockMarks) +
  sum(system, countBlockMarks) +
  (cache_control ? 1 : 0);

/** Warnings for the marks that are not sent, and those that are at another place. */
export function cacheMarkWarnings(
  lost: number,
  moved: number,
  source: string,
  why = 'as their blocks were left out'
): IRWarning[] {
  const warn = (message: string): IRWarning =>
    createWarning('parameter-unsupported', message, { field: 'cache_control', source });
  return [
    ...(lost > 0 ? [warn(`${lost} cache_control mark(s) were not sent, ${why}`)] : []),
    ...(moved > 0
      ? [
          warn(
            `${moved} cache_control mark(s) are now at another place, as the results of tools must come first in a message: another part of the prompt is cached`
          ),
        ]
      : []),
  ];
}

/** The input tokens of the API's `usage`. */
export interface AnthropicInputUsage {
  /** Without the cached ones. */
  input_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  } | null;
  /** How often Anthropic ran its tools. Not tokens, and it can cost extra. */
  server_tool_use?: Readonly<Record<string, unknown>> | null;
}

/** The API counts cached input beside `input_tokens`; `promptTokens` is all input. */
export function cacheUsageToIR(usage: AnthropicInputUsage, completionTokens: number): IRUsage {
  const { cache_read_input_tokens, cache_creation_input_tokens, cache_creation, server_tool_use } =
    usage;
  const promptTokens =
    usage.input_tokens + (cache_read_input_tokens ?? 0) + (cache_creation_input_tokens ?? 0);
  const details = {
    ...(typeof cache_read_input_tokens === 'number' && { cache_read_input_tokens }),
    ...(typeof cache_creation_input_tokens === 'number' && { cache_creation_input_tokens }),
    ...(cache_creation && { cache_creation }),
    ...(server_tool_use && { server_tool_use }),
  };
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    ...(Object.keys(details).length > 0 && { details }),
  };
}
