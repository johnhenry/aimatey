/**
 * Tools that the provider runs for the owner of the key, such as Anthropic's web search and code
 * execution. They can cost extra, and the files of a `container` belong to a whole workspace. So a
 * server that others can reach leaves them out, unless its operator allows them.
 *
 * @module
 */

import type {
  IRChatRequest,
  IRMessage,
  IRTool,
  IRWarning,
  MessageContent,
} from '@johnhenry/aimatey-types';
import { foreignAnthropicBlock, foreignAnthropicBlockToIR } from './anthropic-content.js';
import {
  anthropicToolField,
  type AnthropicClientTool,
  droppedFieldWarning,
  isAnthropicClientTool,
  keptAnthropicTools,
  nativeFields,
} from './native-fields.js';
import { createWarning } from './warnings.js';

type Fields = Record<string, unknown>;
type ForeignBlock = Parameters<typeof foreignAnthropicBlockToIR>[0];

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
 * The fields in `parameters.custom.anthropic` that stay. It is a list of those, as a client that
 * sends the IR itself can put anything there, and the backend sends all of it.
 */
const FIELDS: ReadonlySet<string> = new Set([
  'disable_parallel_tool_use',
  'inference_geo',
  'metadata',
  'output_config',
  'service_tier',
  'tool_choice',
]);

/** The blocks without a type in the IR that stay. A `tool_reference` is from the client's search. */
const BLOCKS: ReadonlySet<unknown> = new Set([
  'document',
  'image',
  'search_result',
  'tool_reference',
]);

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/** The text that stands for a block of the API in the IR. */
const textOf = (block: Fields): string =>
  foreignAnthropicBlockToIR(block as unknown as ForeignBlock).text;

/**
 * The request without the tools that the provider runs, their settings, the `container` and the
 * blocks for them, also in a document or a search result. Of the fields for Anthropic, only those
 * stay that are known to do without them. A block becomes its text. Each has a warning, from the
 * frontend or from here.
 */
export function withoutProviderTools(request: IRChatRequest): IRChatRequest {
  const blockTypes = new Set<string>();

  /** What is in a document, a search result or an image, at every level. */
  const cleanInside = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(cleanInside);
    }
    if (!isObject(value)) {
      return value;
    }
    if (value.type !== 'text' && !BLOCKS.has(value.type)) {
      blockTypes.add(String(value.type));
      return { type: 'text', text: textOf(value) };
    }
    return cleanForeign(value);
  };
  const cleanForeign = (block: Fields): Fields => ({
    ...block,
    ...('content' in block && { content: cleanInside(block.content) }),
    ...(isObject(block.source) &&
      'content' in block.source && {
        source: { ...block.source, content: cleanInside(block.source.content) },
      }),
  });

  // What has a wrong shape stays as it is, for the backend to say so
  const cleanBlock = (content: MessageContent): MessageContent => {
    if (typeof content !== 'object' || content === null) {
      return content;
    }
    if (content.type === 'tool_result') {
      return Array.isArray(content.content)
        ? ({
            ...content,
            content: (content.content as MessageContent[]).map(cleanBlock),
          } as MessageContent)
        : content;
    }
    if (content.type === 'tool_use') {
      return withAnthropic(content, 'providerMetadata', without('caller'));
    }
    if (content.type !== 'text') {
      return content;
    }
    const { block } = (content.providerMetadata?.anthropic ?? {}) as { block?: unknown };
    if (!isObject(block)) {
      return content;
    }
    if (!BLOCKS.has(block.type)) {
      blockTypes.add(String(block.type));
      return withAnthropic(content, 'providerMetadata', without('block'));
    }
    // The text was changed since, so the block is not sent
    if (!foreignAnthropicBlock(content)) {
      return withAnthropic(content, 'providerMetadata', without('block'));
    }
    const cleaned = cleanForeign(block);
    return {
      ...withAnthropic(content, 'providerMetadata', (fields) => ({ ...fields, block: cleaned })),
      // The backend compares the two
      text: textOf(cleaned),
    };
  };
  const messages = request.messages.map(
    (message): IRMessage => ({
      ...withAnthropic(message, 'metadata', without('serverTools', 'container')),
      content:
        typeof message.content === 'string' ? message.content : message.content.map(cleanBlock),
    })
  );

  const kept = keptAnthropicTools(request).filter((entry) => isObject(entry?.tool));
  const removed = kept.filter(({ tool }) => !isAnthropicClientTool(tool));
  const hadSearch = removed.some(({ tool }) => String(tool.type).startsWith('tool_search'));
  // Without the search, Claude would never see a tool with `defer_loading`
  const settings = ['allowed_callers', ...(hadSearch ? ['defer_loading'] : [])];
  const clientTools = kept.filter(({ tool }) => isAnthropicClientTool(tool));
  const left = clientTools.map(({ index, tool }) => ({
    // Each index counts the tools before it
    index: index - removed.filter((other) => other.index < index).length,
    tool: without(...settings)(tool) as AnthropicClientTool,
  }));
  const fields = nativeFields(request, 'anthropic');
  const choice = fields.tool_choice as { type?: string; name?: string } | null | undefined;
  const hasChoice =
    left.length > 0 &&
    (choice?.type !== 'tool' || left.some(({ tool }) => tool.name === choice.name));

  const { warnings: list } = request.metadata ?? {};
  const known = Array.isArray(list) ? (list as IRWarning[]) : [];
  const warned = new Set(known.map((warning) => warning?.field));
  const dropped = [
    ...Object.keys(fields).filter((name) => name !== 'tools' && !FIELDS.has(name)),
    ...removed.map(({ tool }) => anthropicToolField(tool)),
    ...clientTools.flatMap(({ tool }) =>
      settings.filter((name) => name in tool).map((name) => `${anthropicToolField(tool)}.${name}`)
    ),
  ].filter((field) => !warned.has(field));
  const warnings: IRWarning[] = [
    ...dropped.map((field) => droppedFieldWarning(field, 'provider-tools')),
    ...[...blockTypes].map((type) =>
      createWarning(
        'content-type-unsupported',
        `'${type}' was sent as text: tools that the provider runs are not allowed here`,
        { field: 'content', source: 'provider-tools' }
      )
    ),
  ];
  return {
    ...request,
    messages,
    ...(request.parameters && {
      parameters: withAnthropic(request.parameters, 'custom', (all) => ({
        ...Object.fromEntries(
          Object.entries(all).filter(
            ([name]) => FIELDS.has(name) && (hasChoice || name !== 'tool_choice')
          )
        ),
        ...(left.length > 0 && { tools: left }),
      })),
    }),
    ...(Array.isArray(request.tools) && {
      tools: (request.tools as IRTool[]).map((tool) =>
        typeof tool === 'object' && tool !== null
          ? withAnthropic(tool, 'metadata', without(...settings))
          : tool
      ),
    }),
    ...(warnings.length > 0 && {
      metadata: { ...request.metadata, warnings: [...known, ...warnings] },
    }),
  };
}
