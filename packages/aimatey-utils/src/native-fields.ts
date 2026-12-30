/**
 * Fields of a client's request that the IR has no place for.
 *
 * A frontend keeps those that only its own provider knows in `parameters.custom.<format>`, and
 * adds a warning for each field that it cannot pass on. The backend of that provider sends the
 * kept ones and takes their warnings away, so with any other backend the warnings stay.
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
import { createWarning } from './warnings.js';

/** A format whose frontend and backend adapter pass fields on to each other. */
export type NativeFormat = 'openai' | 'anthropic';

/** The warning for `field`, which the provider does not get. */
export function droppedFieldWarning(field: string, source: string): IRWarning {
  return createWarning('parameter-unsupported', `'${field}' was not sent to the provider`, {
    field,
    source,
  });
}

/**
 * Sort the fields of `request` that are not in `known`: `kept` has those in `native`, and
 * `dropped` the names of all of them. A field that is `null` is as good as none.
 */
export function collectNativeFields(
  request: object,
  known: ReadonlySet<string>,
  native: ReadonlySet<string>
): { kept: Record<string, unknown>; dropped: string[] } {
  const others = Object.entries(request).filter(
    ([name, value]) => !known.has(name) && value !== undefined && value !== null
  );
  return {
    kept: Object.fromEntries(others.filter(([name]) => native.has(name))),
    dropped: others.map(([name]) => name),
  };
}

/** The fields that the frontend of `format` kept for its provider. */
export function nativeFields(
  request: IRChatRequest,
  format: NativeFormat
): Readonly<Record<string, unknown>> {
  const fields = request.parameters?.custom?.[format];
  return typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>) : {};
}

/** Settings of a tool for the tools that Anthropic runs, which find it or call it from code. */
export interface AnthropicToolSettings {
  /** Claude does not see the tool until a search finds it. */
  readonly defer_loading?: true;
  /** Who can call it: Claude itself (`direct`), or code that Anthropic runs. */
  readonly allowed_callers?: readonly string[];
}

/** The {@link AnthropicToolSettings} in a tool of the API, or in `metadata.anthropic` of the IR. */
export function anthropicToolSettings(tool: object | null | undefined): AnthropicToolSettings {
  const { defer_loading, allowed_callers } = (tool ?? {}) as Record<string, unknown>;
  return {
    ...(defer_loading === true && { defer_loading }),
    ...(Array.isArray(allowed_callers) && { allowed_callers: allowed_callers as string[] }),
  };
}

/** Whether the client asked that calls of `tool` follow its schema exactly, in this format. */
export function isStrictTool(tool: IRTool, format: NativeFormat): boolean {
  return (tool.metadata?.[format] as { strict?: unknown } | undefined)?.strict === true;
}

/** How closely the client asked OpenAI to look at an image; `undefined` for its default. */
export function imageDetail(block: MessageContent): 'low' | 'high' | undefined {
  const openai = block.type === 'image' ? block.providerMetadata?.openai : undefined;
  return (openai as { detail?: 'low' | 'high' } | undefined)?.detail;
}

/** Whether an image in `messages` has an {@link imageDetail}. */
export function hasImageDetail(messages: readonly IRMessage[]): boolean {
  return messages.some(
    ({ content }) => typeof content !== 'string' && content.some((block) => imageDetail(block))
  );
}

/**
 * A tool that Anthropic defines. The client runs it, such as bash, or Anthropic does, such as web
 * search. Claude knows it by its `type`, and everything else in the entry is passed on as it is.
 */
export interface AnthropicClientTool {
  readonly type: string;
  /** The toolsets, for the computer and the browser, have none. */
  readonly name?: string;
  readonly [field: string]: unknown;
}

/**
 * The families of these tools. The date after them is the version, and any is passed on. It has to
 * be a list, as another tool can bring blocks that the IR has no place for, or need a beta header.
 */
const CLIENT_TOOL = /^(?:bash|text_editor|memory|computer|computer_toolset|browser_toolset)_\d+$/;
const SERVER_TOOL =
  /^(?:(?:web_search|web_fetch|code_execution)_\d+|tool_search_tool_(?:regex|bm25)(?:_\d+)?)$/;

const isOfFamily = (tool: object, family: RegExp): boolean => {
  const { type } = tool as { type?: unknown };
  return typeof type === 'string' && family.test(type) && !('input_schema' in tool);
};

/** Whether the client runs it. */
export function isAnthropicClientTool(tool: object): tool is AnthropicClientTool {
  return isOfFamily(tool, CLIENT_TOOL);
}

/** Whether Anthropic runs it. Its calls and results are in the answer. */
export function isAnthropicServerTool(tool: object): tool is AnthropicClientTool {
  return isOfFamily(tool, SERVER_TOOL);
}

/** The field that a warning about this tool is for. */
export const anthropicToolField = ({ name, type }: { name?: string; type?: string }): string =>
  `tools.${name ?? type}`;

/** A tool that the Anthropic frontend kept, and its place in the client's list. */
export interface KeptAnthropicTool {
  readonly index: number;
  readonly tool: AnthropicClientTool;
}

/** The tools that the Anthropic frontend kept for its provider. */
export function keptAnthropicTools(request: IRChatRequest): readonly KeptAnthropicTool[] {
  const { tools } = nativeFields(request, 'anthropic');
  return Array.isArray(tools) ? (tools as KeptAnthropicTool[]) : [];
}

/** `tools` with the kept ones at their places: the order is part of the prompt that is cached. */
export function withKeptAnthropicTools<T>(
  tools: readonly T[] | undefined,
  kept: readonly KeptAnthropicTool[]
): Array<T | AnthropicClientTool> | undefined {
  if (kept.length === 0) {
    return tools && [...tools];
  }
  const all: Array<T | AnthropicClientTool> = [...(tools ?? [])];
  for (const { index, tool } of kept) {
    all.splice(index, 0, tool);
  }
  return all;
}

/**
 * The toolset that a call belongs to, which its result has to name too: `providerMetadata` for
 * the block of the IR, made of the block of the API.
 */
export function toolsetToIR(block: object): {
  providerMetadata?: { anthropic: { toolset_name: string } };
} {
  const { toolset_name } = block as { toolset_name?: unknown };
  return typeof toolset_name === 'string'
    ? { providerMetadata: { anthropic: { toolset_name } } }
    : {};
}

/** The reverse of {@link toolsetToIR}. */
export function toolsetFromIR(block: {
  readonly providerMetadata?: Readonly<Record<string, unknown>>;
}): { toolset_name?: string } {
  const { toolset_name } = (block.providerMetadata?.anthropic ?? {}) as { toolset_name?: string };
  return toolset_name ? { toolset_name } : {};
}

/**
 * What a call has besides its input, for the block of the IR: its toolset, and its `caller` when
 * code that Anthropic runs made it. A result names only the toolset.
 */
export function callDetailsToIR(block: object): {
  providerMetadata?: { anthropic: { toolset_name?: string; caller?: object } };
} {
  const { caller } = block as { caller?: unknown };
  const anthropic = {
    ...toolsetToIR(block).providerMetadata?.anthropic,
    ...(typeof caller === 'object' && caller && { caller }),
  };
  return Object.keys(anthropic).length > 0 ? { providerMetadata: { anthropic } } : {};
}

/** The reverse of {@link callDetailsToIR}. */
export function callDetailsFromIR(block: {
  readonly providerMetadata?: Readonly<Record<string, unknown>>;
}): { toolset_name?: string; caller?: object } {
  const { caller } = (block.providerMetadata?.anthropic ?? {}) as { caller?: object };
  return { ...toolsetFromIR(block), ...(caller && { caller }) };
}

/** What an answer of Anthropic has besides its content and usage, for an Anthropic client. */
export interface AnthropicAnswerDetails {
  /** The turn goes on: the client sends the answer back as it is. In the IR it is `stop`. */
  readonly stop_reason?: 'pause_turn';
  /** Where the code ran. Its `id` in the next request keeps the files. */
  readonly container?: object;
}

/** `message` with the {@link AnthropicAnswerDetails} in `answer`, in `metadata.anthropic`. */
export function withAnswerDetails(
  message: IRMessage,
  answer: { readonly stop_reason?: string | null; readonly container?: unknown }
): IRMessage {
  const { stop_reason, container } = answer;
  const details: AnthropicAnswerDetails = {
    ...(stop_reason === 'pause_turn' && { stop_reason }),
    ...(typeof container === 'object' && container && { container }),
  };
  return Object.keys(details).length > 0
    ? {
        ...message,
        metadata: {
          ...message.metadata,
          anthropic: { ...(message.metadata?.anthropic as object), ...details },
        },
      }
    : message;
}

/** The reverse of {@link withAnswerDetails}. */
export function answerDetailsOf(message: IRMessage | undefined): AnthropicAnswerDetails {
  const { stop_reason, container } = (message?.metadata?.anthropic ?? {}) as AnthropicAnswerDetails;
  return { ...(stop_reason && { stop_reason }), ...(container && { container }) };
}

/** The request without the warnings for the fields that a backend of `format` does send. */
export function acceptNativeFields(request: IRChatRequest, format: NativeFormat): IRChatRequest {
  const { warnings } = request.metadata;
  if (!warnings?.length) {
    return request;
  }
  const sent = new Set([
    ...Object.keys(nativeFields(request, format)),
    ...(request.tools ?? []).flatMap((tool) =>
      isStrictTool(tool, format) ? [`tools.${tool.name}.strict`] : []
    ),
    ...(format === 'anthropic'
      ? [
          ...keptAnthropicTools(request).map(({ tool }) => anthropicToolField(tool)),
          ...(request.tools ?? []).flatMap((tool) =>
            Object.keys(anthropicToolSettings(tool.metadata?.anthropic as object | undefined)).map(
              (field) => `tools.${tool.name}.${field}`
            )
          ),
        ]
      : []),
    ...(format === 'openai' && hasImageDetail(request.messages) ? ['image_url.detail'] : []),
  ]);
  const rest = warnings.filter(
    ({ category, field, source }) =>
      !['parameter-unsupported', 'tool-unsupported'].includes(category) ||
      source !== `${format}-frontend` ||
      field === undefined ||
      !sent.has(field)
  );
  return rest.length === warnings.length
    ? request
    : {
        ...request,
        metadata: { ...request.metadata, warnings: rest.length > 0 ? rest : undefined },
      };
}
