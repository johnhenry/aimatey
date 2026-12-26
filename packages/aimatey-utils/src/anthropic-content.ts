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
            part.type === 'text' ? part.text : part.type === 'image' ? '[Image: attachment]' : ''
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

type Change = (text: string) => string;

/** Changes the parts of a kept block that `readable()` shows. */
function mapForeignBlock(block: ForeignBlock, change: Change): ForeignBlock {
  const mapText = (content: unknown): unknown =>
    typeof content === 'string'
      ? change(content)
      : Array.isArray(content)
        ? content.map((part: { type?: string; text?: string }) =>
            typeof part.text === 'string' ? { ...part, text: change(part.text) } : part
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
 * the results of tools, the name and context of a document, and the transcript of audio. Not
 * changed are files, addresses, and the input of tool calls.
 */
export function mapContentText<T extends MessageContent>(block: T, change: Change): T;
export function mapContentText(block: MessageContent, change: Change): MessageContent {
  switch (block.type) {
    case 'text': {
      const foreign = foreignAnthropicBlock(block);
      return foreign
        ? foreignAnthropicBlockToIR(mapForeignBlock(foreign, change))
        : { ...block, text: change(block.text) };
    }
    case 'tool_result':
      return {
        ...block,
        content:
          typeof block.content === 'string'
            ? change(block.content)
            : block.content.map((part) => mapContentText(part, change)),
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

/** Every text that `mapContentText()` can change, one per line. */
export function readableContentText(content: string | readonly MessageContent[]): string {
  if (typeof content === 'string') {
    return content;
  }
  const texts: string[] = [];
  for (const block of content) {
    mapContentText(block, (text) => {
      texts.push(text);
      return text;
    });
  }
  return texts.join('\n');
}
