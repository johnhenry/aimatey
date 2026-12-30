/**
 * Content of the Anthropic API that the IR has no type for: a document given as text, as a
 * list of content or by file id, an image by file id, a search result, and the calls and results
 * of tools that Anthropic runs, such as web search.
 *
 * In the IR each is a text that every provider can read, and has the block as it was in
 * `providerMetadata`, for the Anthropic backend.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/citations
 * @module
 */

import type { MessageContent, TextContent } from '@johnhenry/aimatey-types';
import { stringifyWithoutFiles } from './content-sources.js';

/** A block of the API without a type in the IR. */
interface ForeignBlock {
  readonly type: string;
  readonly title?: string | null;
  readonly context?: string | null;
  readonly source?: unknown;
  readonly content?: unknown;
}

interface ForeignSource {
  readonly type?: string;
  readonly data?: string;
  readonly content?: unknown;
}

/**
 * A call of a tool that Anthropic runs, or its result. The API wants both back unchanged: a call
 * without its result fails, and so does a result whose `encrypted_content` was changed.
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/server-tools
 */
export interface AnthropicServerToolBlock {
  readonly type:
    | 'server_tool_use'
    | 'web_search_tool_result'
    | 'web_fetch_tool_result'
    | 'code_execution_tool_result'
    | 'bash_code_execution_tool_result'
    | 'text_editor_code_execution_tool_result'
    | 'tool_search_tool_result'
    // A file that the code made, or one for it
    | 'container_upload';
  readonly [field: string]: unknown;
}

/** The names in `server_tool_use`. Each result has the type `<name>_tool_result`. */
const SERVER_TOOL_NAME =
  /^(?:web_search|web_fetch|(?:(?:bash|text_editor)_)?code_execution|tool_search_tool_(?:regex|bm25))$/;
const SERVER_TOOL_RESULT =
  /^(?:(?:web_search|web_fetch|(?:(?:bash|text_editor)_)?code_execution|tool_search)_tool_result|container_upload)$/;

/**
 * Whether it is an {@link AnthropicServerToolBlock}. Those of other tools, such as the advisor, are
 * not, as they need a beta header.
 */
export function isAnthropicServerToolBlock(
  block: { readonly type: string; readonly name?: unknown } | null | undefined
): block is AnthropicServerToolBlock {
  return (
    typeof block?.type === 'string' &&
    (block.type === 'server_tool_use'
      ? SERVER_TOOL_NAME.test(String(block.name))
      : SERVER_TOOL_RESULT.test(block.type))
  );
}

/**
 * Whether only the API of Anthropic itself takes the block: that of a tool that it runs, a file for
 * code execution, or a tool that a search of the client found.
 */
export const isAnthropicOnlyBlock = (block: { readonly type: string }): boolean =>
  isAnthropicServerToolBlock(block) || block.type === 'tool_reference';

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((part: { type?: string; text?: string }) =>
            part?.type === 'text' ? part.text : part?.type === 'image' ? '[Image: attachment]' : ''
          )
          .join('\n')
      : '';

/** `value` without what only Anthropic can read. */
function withoutEncrypted(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(withoutEncrypted)
    : typeof value === 'object' && value
      ? Object.fromEntries(
          Object.entries(value).flatMap(([field, inner]) =>
            field.startsWith('encrypted_') ? [] : [[field, withoutEncrypted(inner)]]
          )
        )
      : value;
}

function readable(block: ForeignBlock): string {
  if (block.type === 'search_result') {
    return `[Search result: ${[block.title, block.source].filter(Boolean).join(', ')}]\n${textOf(block.content)}`;
  }
  if (block.type !== 'document' && block.type !== 'image') {
    // A call can have a changed name, so not `isAnthropicServerToolBlock()` for it
    return stringifyWithoutFiles(
      block.type === 'server_tool_use' || isAnthropicOnlyBlock(block)
        ? withoutEncrypted(block)
        : block
    );
  }
  const kind = block.type === 'image' ? 'Image' : 'Document';
  const source = block.source as ForeignSource | undefined;
  const text = source?.type === 'text' ? source.data : textOf(source?.content);
  return [`[${kind}: ${block.title || 'attachment'}]`, block.context, text]
    .filter(Boolean)
    .join('\n');
}

/** The IR of a block of the Anthropic API that has no type of its own there. */
export function foreignAnthropicBlockToIR(block: ForeignBlock): TextContent {
  const text = readable(block);
  // Other blocks were never sent as they are, and may need a beta header
  return ['document', 'image', 'search_result'].includes(block.type) || isAnthropicOnlyBlock(block)
    ? { type: 'text', text, providerMetadata: { anthropic: { block } } }
    : { type: 'text', text };
}

/**
 * The block that `foreignAnthropicBlockToIR()` kept, if any. When only the text was changed
 * since, for example to redact it, the block has what was removed, and is not given back;
 * `mapContentText()` changes both.
 */
export function foreignAnthropicBlock(content: MessageContent): ForeignBlock | undefined {
  if (content.type !== 'text') {
    return undefined;
  }
  const { block } = (content.providerMetadata?.anthropic ?? {}) as { block?: ForeignBlock };
  return block && readable(block) === content.text ? block : undefined;
}

/** One entry of the `citations` of a text: a quote, and where it is in which source. */
export interface AnthropicCitation {
  readonly type: string;
  readonly cited_text?: string;
  readonly [field: string]: unknown;
}

/** The `citations` of a text block of the API, for its {@link TextContent}. */
export const anthropicCitationsToIR = (
  citations: readonly AnthropicCitation[] | null | undefined
): Pick<TextContent, 'providerMetadata'> =>
  citations?.length ? { providerMetadata: { anthropic: { citations } } } : {};

/** The `citations` that {@link anthropicCitationsToIR} kept, for a text block of the API. */
export function anthropicCitationsFromIR(content: TextContent): {
  citations?: readonly AnthropicCitation[];
} {
  const { citations } = (content.providerMetadata?.anthropic ?? {}) as { citations?: unknown };
  return Array.isArray(citations) && citations.length > 0 ? { citations } : {};
}

type Change = (text: string) => string;

/** Changes every text in the input of a call. */
const mapInput = (value: unknown, change: Change): unknown =>
  typeof value === 'string'
    ? change(value)
    : Array.isArray(value)
      ? value.map((inner) => mapInput(inner, change))
      : typeof value === 'object' && value
        ? Object.fromEntries(
            Object.entries(value).map(([field, inner]) => [field, mapInput(inner, change)])
          )
        : value;

/** A long text in base64. Shorter ones are looked at like any text. */
const isOpaque = (text: unknown): boolean =>
  typeof text === 'string' && text.length >= 200 && !/[^\w+/=\n\r-]/.test(text);

/** Changes all that is in `value`, also names of fields and numbers, but no files. */
function mapAll(value: unknown, change: Change): unknown {
  if (typeof value === 'string') {
    return change(value);
  }
  if (typeof value === 'number') {
    const text = String(value);
    const changed = change(text);
    return changed === text ? value : changed;
  }
  if (Array.isArray(value)) {
    return value.map((inner) => mapAll(inner, change));
  }
  if (typeof value !== 'object' || !value) {
    return value;
  }
  const isFile = (value as { type?: unknown }).type === 'base64';
  return Object.fromEntries(
    Object.entries(value).map(([field, inner]) => [
      change(field),
      (field.startsWith('encrypted_') || (isFile && field === 'data')) && isOpaque(inner)
        ? inner
        : mapAll(inner, change),
    ])
  );
}

/**
 * Whether `mapped`, made of `original`, needs no further change: none in a field that was left as
 * it is, and none in the text as a whole.
 */
function isAllChanged(original: unknown, mapped: unknown, change: Change): boolean {
  const all = JSON.stringify(mapAll(original, change));
  const whole = JSON.stringify(mapped, (_, part: unknown) => (isOpaque(part) ? '' : part));
  // Both always run: a `change` can also only look for something
  return change(whole) === whole && all === JSON.stringify(mapped);
}

/**
 * Changes the quotes and titles in the citations of a text. They are left out when something else
 * in them has to change.
 */
function mapCitations(block: TextContent, change: Change): Pick<TextContent, 'providerMetadata'> {
  const { citations } = anthropicCitationsFromIR(block);
  if (!citations) {
    return {};
  }
  // A client can send anything in the list
  const mapped = citations.map((citation: unknown) =>
    typeof citation === 'object' && citation && !Array.isArray(citation)
      ? Object.fromEntries(
          Object.entries(citation).map(([field, value]) => [
            field,
            CITED_TEXTS.has(field) && typeof value === 'string' ? change(value) : value,
          ])
        )
      : citation
  );
  const { citations: _, ...anthropic } = block.providerMetadata?.anthropic as Record<
    string,
    unknown
  >;
  return {
    providerMetadata: {
      ...block.providerMetadata,
      anthropic: {
        ...anthropic,
        ...(isAllChanged(citations, mapped, change) && { citations: mapped }),
      },
    },
  };
}

const CITED_TEXTS = new Set(['cited_text', 'document_title', 'title']);

/** What says which thing a block is about. The API would not find it under another name. */
const REFERENCES = new Set([
  ...['type', 'id', 'name', 'caller', 'file_id', 'media_type', 'tool_name', 'tool_use_id'],
  'error_code',
]);

/** Changes every text in the block of a tool that Anthropic runs. */
function mapServerToolBlock(value: unknown, change: Change): unknown {
  if (typeof value === 'string') {
    return change(value);
  }
  if (Array.isArray(value)) {
    return value.map((inner) => mapServerToolBlock(inner, change));
  }
  if (typeof value !== 'object' || !value) {
    return value;
  }
  const isFile = (value as { type?: unknown }).type === 'base64';
  return Object.fromEntries(
    Object.entries(value).map(([field, inner]) => [
      field,
      REFERENCES.has(field) || field.startsWith('encrypted_') || (isFile && field === 'data')
        ? inner
        : mapServerToolBlock(inner, change),
    ])
  );
}

/** Changes the parts of a kept block that `readable()` shows. */
function mapForeignBlock(block: ForeignBlock, change: Change): ForeignBlock {
  if (isAnthropicOnlyBlock(block)) {
    const { input } = block as { input?: unknown };
    return {
      ...(mapServerToolBlock({ ...block, input: undefined }, change) as ForeignBlock),
      // Its fields have names of their own, such as `url`
      ...(input !== undefined && { input: mapInput(input, change) }),
    };
  }
  const mapText = (content: unknown): unknown =>
    typeof content === 'string'
      ? change(content)
      : Array.isArray(content)
        ? content.map((part: { type?: string; text?: string }) =>
            typeof part?.text === 'string' ? { ...part, text: change(part.text) } : part
          )
        : content;
  const { title, context, source, content } = block;
  const inner = source as ForeignSource | undefined;
  return {
    ...block,
    ...(title && { title: change(title) }),
    ...(context && { context: change(context) }),
    ...(content !== undefined && { content: mapText(content) }),
    ...(typeof source === 'string' && { source: change(source) }),
    ...(inner?.type === 'text' && inner.data && { source: { ...inner, data: change(inner.data) } }),
    ...(inner?.type === 'content' && { source: { ...inner, content: mapText(inner.content) } }),
  };
}

/**
 * Apply `change` to every text of a block that a model reads, for example to redact it: text,
 * the results of tools, the name and context of a document, the quotes in citations, and the transcript of audio. Not
 * changed are files, addresses, and the input of tool calls.
 *
 * A block of the Anthropic API that the IR has no type for is looked at as a whole. When a place
 * has to change that the API needs as it is, such as an id, only the changed text is left of it.
 *
 * @param changeResult - For the texts in the result of a tool, which are often data
 */
export function mapContentText<T extends MessageContent>(
  block: T,
  change: Change,
  changeResult?: Change
): T;
export function mapContentText(
  block: MessageContent,
  change: Change,
  changeResult: Change = change
): MessageContent {
  switch (block.type) {
    case 'text': {
      const foreign = foreignAnthropicBlock(block);
      if (foreign) {
        const mapped = mapForeignBlock(foreign, change);
        if (isAllChanged(foreign, mapped, change)) {
          return foreignAnthropicBlockToIR(mapped);
        }
        const all = { ...(mapAll(foreign, change) as object), type: foreign.type };
        return { type: 'text', text: change(readable(all)) };
      }
      // Clients send blocks without `text` too
      return typeof block.text === 'string'
        ? { ...block, text: change(block.text), ...mapCitations(block, change) }
        : block;
    }
    case 'tool_use': {
      const details = block.providerMetadata?.anthropic;
      if (!details || isAllChanged(details, details, change)) {
        return block;
      }
      const { anthropic: _, ...providerMetadata } = block.providerMetadata;
      return { ...block, providerMetadata };
    }
    case 'tool_result':
      return {
        ...block,
        content:
          typeof block.content === 'string'
            ? changeResult(block.content)
            : block.content.map((part) => mapContentText(part, changeResult)),
      };
    case 'document': {
      const { filename, providerMetadata } = block;
      const anthropic = providerMetadata?.anthropic as { context?: string } | undefined;
      return {
        ...block,
        ...(filename && { filename: change(filename) }),
        ...(anthropic?.context && {
          providerMetadata: {
            ...providerMetadata,
            anthropic: { ...anthropic, context: change(anthropic.context) },
          },
        }),
      };
    }
    case 'audio':
      return block.transcript ? { ...block, transcript: change(block.transcript) } : block;
    default:
      return block;
  }
}
