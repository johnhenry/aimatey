import type { IRMessage, TextContent, ToolUseContent } from '@johnhenry/aimatey-types';
import {
  type AnthropicCitation,
  type AnthropicServerToolBlock,
  anthropicCitationsToIR,
  type AnthropicThinkingBlock,
  parseToolArguments,
  takeAnthropicThinking,
} from '@johnhenry/aimatey-utils';
import type { StreamedToolCall } from './shared.js';

/** A call of a tool that Anthropic runs, or its result. The input of a call comes in parts. */
export interface StreamedServerTool {
  readonly block: AnthropicServerToolBlock;
  args: string;
}

/**
 * The message of an answer with thinking, citations or tools that Anthropic runs. Its blocks stay
 * in the order of the API.
 */
export function messageOfBlocks(
  thinking: ReadonlyMap<number, AnthropicThinkingBlock>,
  texts: ReadonlyMap<number, string>,
  citations: ReadonlyMap<number, readonly AnthropicCitation[]>,
  calls: ReadonlyMap<number, StreamedToolCall>,
  serverTools: ReadonlyMap<number, StreamedServerTool> = new Map()
): IRMessage {
  type Block = AnthropicThinkingBlock | AnthropicServerToolBlock | TextContent | ToolUseContent;
  const indexes = [
    ...new Set([...thinking.keys(), ...texts.keys(), ...calls.keys(), ...serverTools.keys()]),
  ].sort((a, b) => a - b);
  const { blocks: rest, metadata } = takeAnthropicThinking(
    indexes.flatMap((index): Block[] => {
      const thought = thinking.get(index);
      if (thought) {
        return [thought];
      }
      const serverTool = serverTools.get(index);
      if (serverTool) {
        const { block, args } = serverTool;
        if (block.type !== 'server_tool_use') {
          return [block];
        }
        const input = args ? parseToolArguments(args) : (block.input ?? {});
        // As for the calls below
        return input ? [{ ...block, input }] : [];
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
    }),
    { serverTools: true }
  );
  const blocks = rest as Array<TextContent | ToolUseContent>;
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
