/**
 * What is up to the owner of the key: tools that the provider runs, such as Anthropic's web search
 * and code execution, the files of a workspace, and settings that change the price or where and
 * how long the data is kept. A server that others can reach leaves them out, unless its operator
 * allows them. The operator can still set them in a middleware, which runs after this.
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
 * sends the IR itself can put anything there, and the backend sends all of it. Not `inference_geo`,
 * which overrides the default region of the workspace, and not `service_tier`.
 */
const FIELDS: ReadonlySet<string> = new Set([
  'disable_parallel_tool_use',
  'metadata',
  'output_config',
  'tool_choice',
]);

/**
 * The same for `parameters.custom.openai`. Not `metadata`, which is for stored answers, and not
 * `prompt_cache_retention`, which keeps the data longer.
 */
const OPENAI_FIELDS: ReadonlySet<string> = new Set([
  'parallel_tool_calls',
  'prompt_cache_key',
  'reasoning_effort',
  'safety_identifier',
  'verbosity',
]);

/** The other entries of `parameters.custom` that stay, for any provider. */
const CUSTOM: ReadonlySet<string> = new Set([
  'cache_control',
  'documents',
  'reasoning_effort',
  'repeatPenalty',
  'return_citations',
  'return_images',
  'search_domain_filter',
  'search_recency_filter',
  'thinking',
  'transforms',
]);

/** The blocks without a type in the IR that stay. A `tool_reference` is from the client's search. */
const BLOCKS: ReadonlySet<unknown> = new Set([
  'document',
  'image',
  'search_result',
  'tool_reference',
]);

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/** Whether it is a file that was uploaded to the workspace. A client cannot have one of its own. */
const isWorkspaceFile = ({ source }: Fields): boolean => isObject(source) && source.type === 'file';

/** The text that stands for a block of the API in the IR. */
const textOf = (block: Fields): string =>
  foreignAnthropicBlockToIR(block as unknown as ForeignBlock).text;

/**
 * The entries of `parameters.custom` that stay, except `anthropic`, and the names of the others.
 * `store: false` of OpenAI stays too, as a client can only ask for less with it.
 */
function cleanCustom(custom: Fields): { kept: Fields; dropped: string[] } {
  const dropped: string[] = [];
  const kept = Object.entries(custom).flatMap(([name, value]): Array<[string, unknown]> => {
    if (name === 'anthropic' && isObject(value)) {
      return [[name, value]];
    }
    if (name === 'openai' && isObject(value)) {
      const fields = Object.entries(value).filter(([field, setting]) => {
        const stays = OPENAI_FIELDS.has(field) || (field === 'store' && setting === false);
        if (!stays) {
          dropped.push(field);
        }
        return stays;
      });
      return [[name, Object.fromEntries(fields)]];
    }
    if (CUSTOM.has(name)) {
      return [[name, value]];
    }
    dropped.push(`custom.${name}`);
    return [];
  });
  return { kept: Object.fromEntries(kept), dropped };
}

/**
 * The request without what is up to the owner of the key: the tools that the provider runs, their
 * settings, the `container`, files of the workspace and the blocks for them, also in a document or
 * a search result. Of the fields for a provider in `parameters.custom`, only those stay that are
 * known to do without them. A block becomes its text. Each has a warning, from the frontend or
 * from here.
 */
export function withoutProviderTools(request: IRChatRequest): IRChatRequest {
  const blockTypes = new Set<string>();
  const files = new Set<Fields>();

  /** Whether the block can stay. What is in it is checked apart. */
  const stays = (block: Fields): boolean => {
    if (!BLOCKS.has(block.type)) {
      blockTypes.add(String(block.type));
      return false;
    }
    if (isWorkspaceFile(block)) {
      files.add(block);
      return false;
    }
    return true;
  };

  /** What is in a document, a search result or an image, at every level. */
  const cleanInside = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(cleanInside);
    }
    if (!isObject(value)) {
      return value;
    }
    if (value.type !== 'text' && !stays(value)) {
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
    if (!stays(block)) {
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

  const custom = request.parameters?.custom as unknown;
  const others = isObject(custom) ? cleanCustom(custom) : undefined;

  const { warnings: list } = request.metadata ?? {};
  const known = Array.isArray(list) ? (list as IRWarning[]) : [];
  const warned = new Set(known.map((warning) => warning?.field));
  const dropped = [
    ...(others?.dropped ?? []),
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
    ...(files.size > 0
      ? [
          createWarning(
            'content-type-unsupported',
            'A file by `file_id` was not sent: files of the workspace are not allowed here',
            { field: 'content', source: 'provider-tools' }
          ),
        ]
      : []),
  ];
  return {
    ...request,
    messages,
    ...(request.parameters && {
      parameters: withAnthropic(
        { ...request.parameters, ...(custom !== undefined && { custom: others?.kept }) },
        'custom',
        (all) => ({
          ...Object.fromEntries(
            Object.entries(all).filter(
              ([name]) => FIELDS.has(name) && (hasChoice || name !== 'tool_choice')
            )
          ),
          ...(left.length > 0 && { tools: left }),
        })
      ),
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

/** The entries of `metadata.custom` by which a router picks the backend. */
const ROUTING: ReadonlySet<string> = new Set(['backend', 'capabilityRequirements']);

/**
 * The request without a choice of the backend by the client, with a warning. The options of the
 * operator go into the same place, so this has to run before they are added. The request can have
 * any shape, as it was not validated yet.
 */
export function withoutBackendChoice(request: IRChatRequest): IRChatRequest {
  const metadata = request.metadata as unknown;
  const custom = isObject(metadata) ? metadata.custom : undefined;
  const chosen = isObject(custom) ? Object.keys(custom).filter((name) => ROUTING.has(name)) : [];
  if (chosen.length === 0) {
    return request;
  }
  const { warnings } = request.metadata;
  return {
    ...request,
    metadata: {
      ...request.metadata,
      custom: without(...chosen)(custom as Fields),
      warnings: [
        ...(Array.isArray(warnings) ? (warnings as IRWarning[]) : []),
        ...chosen.map((name) =>
          createWarning(
            'parameter-unsupported',
            `'${name}' was left out: the server picks the backend`,
            { field: `metadata.custom.${name}`, source: 'provider-tools' }
          )
        ),
      ],
    },
  };
}
