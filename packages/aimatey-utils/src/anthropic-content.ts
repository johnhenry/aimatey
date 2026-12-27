/**
 * Content of the Anthropic API that the IR has no type for: a document given as text, as a
 * list of content or by file id, an image by file id, and a search result.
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

function readable(block: ForeignBlock): string {
  if (block.type === 'search_result') {
    return `[Search result: ${[block.title, block.source].filter(Boolean).join(', ')}]\n${textOf(block.content)}`;
  }
  if (block.type !== 'document' && block.type !== 'image') {
    return stringifyWithoutFiles(block);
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
  return ['document', 'image', 'search_result'].includes(block.type)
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

/** Changes the quotes and titles in the citations of a text. */
function mapCitations(block: TextContent, change: Change): Pick<TextContent, 'providerMetadata'> {
  const { citations } = anthropicCitationsFromIR(block);
  return citations
    ? {
        providerMetadata: {
          ...block.providerMetadata,
          anthropic: {
            ...(block.providerMetadata?.anthropic as object),
            // A client can send anything in the list
            citations: citations.map((citation: unknown) =>
              typeof citation === 'object' && citation && !Array.isArray(citation)
                ? Object.fromEntries(
                    Object.entries(citation).map(([field, value]) => [
                      field,
                      CITED_TEXTS.has(field) && typeof value === 'string' ? change(value) : value,
                    ])
                  )
                : citation
            ),
          },
        },
      }
    : {};
}

const CITED_TEXTS = new Set(['cited_text', 'document_title', 'title']);

/** Changes the parts of a kept block that `readable()` shows. */
function mapForeignBlock(block: ForeignBlock, change: Change): ForeignBlock {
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
        return foreignAnthropicBlockToIR(mapForeignBlock(foreign, change));
      }
      // Clients send blocks without `text` too
      return typeof block.text === 'string'
        ? { ...block, text: change(block.text), ...mapCitations(block, change) }
        : block;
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
