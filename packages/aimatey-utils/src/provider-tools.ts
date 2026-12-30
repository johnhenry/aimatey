/**
 * Tools that the provider runs for the owner of the key, such as Anthropic's web search and code
 * execution. They can cost extra, and the files of a `container` belong to a whole workspace. So a
 * server that others can reach leaves them out, unless its operator allows them.
 *
 * @module
 */

import type { IRChatRequest, IRMessage, IRWarning, MessageContent } from '@johnhenry/aimatey-types';
import { isAnthropicServerToolBlock } from './anthropic-content.js';
import { isAnthropicServerTool, keptAnthropicTools, nativeFields } from './native-fields.js';
import { createWarning } from './warnings.js';

type Fields = Record<string, unknown>;

/** `holder` with `key.anthropic` changed. */
function withAnthropic<T extends object>(
  holder: T,
  key: 'metadata' | 'providerMetadata' | 'custom',
  change: (fields: Fields) => Fields
): T {
  const outer = (holder as Fields)[key] as Fields | undefined;
  const fields = outer?.anthropic;
  return typeof fields === 'object' && fields
    ? { ...holder, [key]: { ...outer, anthropic: change(fields as Fields) } }
    : holder;
}

const without =
  (...names: string[]) =>
  (fields: Fields): Fields =>
    Object.fromEntries(Object.entries(fields).filter(([name]) => !names.includes(name)));

/**
 * The request without the tools that the provider runs, their settings, the `container` and the
 * blocks for them. The warnings of the frontend for these fields stay; a block becomes its text,
 * with a warning.
 */
export function withoutProviderTools(request: IRChatRequest): IRChatRequest {
  const blockTypes = new Set<string>();
  const cleanBlock = (content: MessageContent): MessageContent => {
    if (content.type === 'tool_result' && typeof content.content !== 'string') {
      return { ...content, content: content.content.map(cleanBlock) } as MessageContent;
    }
    if (content.type === 'tool_use') {
      return withAnthropic(content, 'providerMetadata', without('caller'));
    }
    const { block } = ((content as { providerMetadata?: Fields }).providerMetadata?.anthropic ??
      {}) as { block?: { type: string } };
    if (content.type !== 'text' || !isAnthropicServerToolBlock(block)) {
      return content;
    }
    blockTypes.add(block.type);
    return withAnthropic(content, 'providerMetadata', without('block'));
  };
  const messages = request.messages.map(
    (message): IRMessage => ({
      ...withAnthropic(message, 'metadata', without('serverTools', 'container')),
      content:
        typeof message.content === 'string' ? message.content : message.content.map(cleanBlock),
    })
  );

  const kept = keptAnthropicTools(request);
  const removed = kept.filter(({ tool }) => isAnthropicServerTool(tool));
  const left = kept
    .filter(({ tool }) => !isAnthropicServerTool(tool))
    // Each index counts the tools before it
    .map(({ index, tool }) => ({
      index: index - removed.filter((other) => other.index < index).length,
      tool,
    }));
  const choice = nativeFields(request, 'anthropic').tool_choice as
    | { type?: string; name?: string }
    | undefined;
  const hasChoice =
    left.length > 0 &&
    (choice?.type !== 'tool' || left.some(({ tool }) => tool.name === choice.name));
  const hadSearch = removed.some(({ tool }) => tool.type.startsWith('tool_search'));

  const warnings: IRWarning[] = [...blockTypes].map((type) =>
    createWarning(
      'content-type-unsupported',
      `'${type}' was sent as text: tools that the provider runs are not allowed here`,
      { field: 'content', source: 'provider-tools' }
    )
  );
  return {
    ...request,
    messages,
    ...(request.parameters && {
      parameters: withAnthropic(request.parameters, 'custom', (fields) => ({
        ...without('container', 'tools', ...(hasChoice ? [] : ['tool_choice']))(fields),
        ...(left.length > 0 && { tools: left }),
      })),
    }),
    ...(request.tools && {
      tools: request.tools.map((tool) =>
        withAnthropic(
          tool,
          'metadata',
          // Without the search, Claude would never see such a tool
          without('allowed_callers', ...(hadSearch ? ['defer_loading'] : []))
        )
      ),
    }),
    ...(warnings.length > 0 && {
      metadata: {
        ...request.metadata,
        warnings: [...(request.metadata.warnings ?? []), ...warnings],
      },
    }),
  };
}
