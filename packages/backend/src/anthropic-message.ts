import type { IRMessage, TextContent, ToolUseContent } from '@johnhenry/aimatey-types';
import {
  type AnthropicCitation,
  anthropicCitationsToIR,
  type AnthropicThinkingBlock,
  parseToolArguments,
  takeAnthropicThinking,
} from '@johnhenry/aimatey-utils';
import type { StreamedToolCall } from './shared.js';

/** The message of an answer with thinking or citations. Its blocks stay in the order of the API. */
export function messageOfBlocks(
  thinking: ReadonlyMap<number, AnthropicThinkingBlock>,
  texts: ReadonlyMap<number, string>,
  citations: ReadonlyMap<number, readonly AnthropicCitation[]>,
  calls: ReadonlyMap<number, StreamedToolCall>
): IRMessage {
  const indexes = [...thinking.keys(), ...texts.keys(), ...calls.keys()].sort((a, b) => a - b);
  const { blocks, metadata } = takeAnthropicThinking(
    indexes.flatMap((index): Array<AnthropicThinkingBlock | TextContent | ToolUseContent> => {
      const thought = thinking.get(index);
      if (thought) {
        return [thought];
      }
      const call = calls.get(index);
      if (call) {
        const input = parseToolArguments(call.args);
        // Without readable input, the answer was cut there.
        const { id, name, providerMetadata } = call;
        return input
          ? [{ type: 'tool_use', id, name, input, ...(providerMetadata && { providerMetadata }) }]
          : [];
      }
      const text = texts.get(index);
      return text ? [{ type: 'text', text, ...anthropicCitationsToIR(citations.get(index)) }] : [];
    })
  );
  const [first] = blocks;
  return {
    role: 'assistant',
    // An empty list is not valid.
    content:
      blocks.length === 0
        ? [{ type: 'text', text: '' }]
        : blocks.length === 1 && first?.type === 'text' && !first.providerMetadata
          ? first.text
          : blocks,
    ...(metadata && { metadata }),
  };
}
