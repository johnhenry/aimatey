/**
 * Test helper utilities - assertions and test builders
 */

import type {
  IRChatRequest,
  IRChatResponse,
  IRStreamChunk,
  IRMessage,
  MessageContent,
} from '@johnhenry/aimatey-types';

/** Without a test framework, so that the package loads in any of them, and in a script. */
function check(holds: boolean, message: string): asserts holds {
  if (!holds) {
    throw new Error(message);
  }
}

/** The IR has `tool_calls`. Mocks with `tool_use` passed before, so they still do. */
const TOOL_FINISH_REASONS = ['tool_calls', 'tool_use'];

const isPresent = (value: unknown): boolean => value !== undefined && value !== null;

function checkPresent(value: object, fields: readonly string[], of: string): void {
  for (const field of fields) {
    check(isPresent((value as Record<string, unknown>)[field]), `${of} has no \`${field}\``);
  }
}

function checkOneOf(value: string, allowed: readonly string[], of: string): void {
  check(allowed.includes(value), `${of} is '${value}', not one of ${allowed.join(', ')}`);
}

/**
 * Assert that a response has the correct structure
 */
export function assertValidChatResponse(response: IRChatResponse): void {
  check(isPresent(response), 'There is no response');
  checkPresent(response, ['message', 'finishReason', 'metadata'], 'The response');
  const { message, usage, finishReason, metadata } = response;
  checkOneOf(message.role, ['assistant'], 'The role of the response');
  check(
    Array.isArray(message.content) && message.content.length > 0,
    'The content of the response is not a list with blocks'
  );
  check(isPresent(usage), 'The response has no `usage`');
  for (const field of ['promptTokens', 'completionTokens', 'totalTokens'] as const) {
    const count: unknown = usage![field];
    check(
      typeof count === 'number' && count >= 0,
      `\`usage.${field}\` is ${JSON.stringify(count)}, not a count`
    );
  }
  checkOneOf(
    finishReason,
    ['stop', 'length', ...TOOL_FINISH_REASONS, 'content_filter'],
    'The finish reason'
  );
  checkPresent(metadata, ['requestId', 'timestamp'], 'The metadata of the response');
}

/**
 * Assert that a stream chunk has the correct structure
 */
export function assertValidStreamChunk(chunk: IRStreamChunk): void {
  check(isPresent(chunk), 'There is no chunk');
  checkOneOf(
    chunk.type,
    ['start', 'content', 'tool_use', 'error', 'metadata', 'done'],
    'The type of the chunk'
  );
}

/**
 * Assert that a request has the correct structure
 */
export function assertValidChatRequest(request: IRChatRequest): void {
  check(isPresent(request), 'There is no request');
  check(
    Array.isArray(request.messages) && request.messages.length > 0,
    'The request has no messages'
  );
  for (const message of request.messages) {
    assertValidMessage(message);
  }
  checkPresent(request, ['parameters', 'metadata'], 'The request');
  checkPresent(request.metadata, ['requestId', 'timestamp'], 'The metadata of the request');
}

/**
 * Assert that a message has the correct structure
 */
export function assertValidMessage(message: IRMessage): void {
  check(isPresent(message), 'There is no message');
  checkOneOf(message.role, ['user', 'assistant', 'system', 'tool'], 'The role of the message');
  checkPresent(message, ['content'], 'The message');

  if (Array.isArray(message.content)) {
    check(message.content.length > 0, 'The content of the message is an empty list');
    for (const content of message.content) {
      assertValidMessageContent(content);
    }
  }
}

/**
 * Assert that message content has the correct structure
 */
export function assertValidMessageContent(content: MessageContent): void {
  check(isPresent(content), 'There is no content');
  checkPresent(content, ['type'], 'The content');
  const of = `The \`${content.type}\` block`;

  switch (content.type) {
    case 'text':
      check(typeof content.text === 'string', `${of} has no \`text\``);
      break;

    case 'image':
      checkPresent(content, ['source'], of);
      checkPresent(content.source, ['type'], 'The source of the image');
      break;

    case 'tool_use':
      checkPresent(content, ['id', 'name', 'input'], of);
      break;

    case 'tool_result':
      checkPresent(content, ['toolUseId', 'content'], of);
      break;
  }
}

/**
 * Assert that response contains text
 */
export function assertResponseHasText(response: IRChatResponse): void {
  check(Array.isArray(response.message.content), 'Response content must be an array');
  const text = response.message.content.find((c: MessageContent) => c.type === 'text');
  check(text?.type === 'text' && Boolean(text.text?.length), 'The response has no text');
}

/**
 * Assert that response contains tool use
 */
export function assertResponseHasToolUse(response: IRChatResponse): void {
  check(Array.isArray(response.message.content), 'Response content must be an array');
  const call = response.message.content.find((c: MessageContent) => c.type === 'tool_use');
  check(isPresent(call), 'The response has no call of a tool');
  assertValidMessageContent(call!);
  checkOneOf(response.finishReason, TOOL_FINISH_REASONS, 'The finish reason');
}

/**
 * Assert that streaming produces expected sequence
 */
export async function assertValidStreamSequence(
  stream: AsyncIterable<IRStreamChunk>
): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];

  for await (const chunk of stream) {
    assertValidStreamChunk(chunk);
    chunks.push(chunk);
  }

  check(chunks.length > 0, 'The stream has no chunks');
  checkOneOf(chunks[0]!.type, ['start'], 'The first chunk');
  checkOneOf(chunks.at(-1)!.type, ['done'], 'The last chunk');

  return chunks;
}

/**
 * Build a simple chat request for testing
 */
export function buildChatRequest(
  userMessage: string,
  options?: {
    model?: string;
    temperature?: number;
    maxTokens?: number;
    systemMessage?: string;
  }
): IRChatRequest {
  const messages: IRMessage[] = [];

  if (options?.systemMessage) {
    messages.push({
      role: 'system',
      content: [{ type: 'text', text: options.systemMessage }],
    });
  }

  messages.push({
    role: 'user',
    content: [{ type: 'text', text: userMessage }],
  });

  return {
    messages,
    parameters: {
      model: options?.model || 'test-model',
      temperature: options?.temperature ?? 0.7,
      maxTokens: options?.maxTokens ?? 100,
    },
    metadata: {
      requestId: `test-${Date.now()}`,
      timestamp: Date.now(),
    },
  };
}

/**
 * Build a multi-turn chat request for testing
 */
export function buildMultiTurnRequest(
  exchanges: Array<{ user: string; assistant: string }>,
  finalUserMessage: string,
  options?: {
    model?: string;
    temperature?: number;
    maxTokens?: number;
  }
): IRChatRequest {
  const messages: IRMessage[] = [];

  for (const exchange of exchanges) {
    messages.push({
      role: 'user',
      content: [{ type: 'text', text: exchange.user }],
    });
    messages.push({
      role: 'assistant',
      content: [{ type: 'text', text: exchange.assistant }],
    });
  }

  messages.push({
    role: 'user',
    content: [{ type: 'text', text: finalUserMessage }],
  });

  return {
    messages,
    parameters: {
      model: options?.model || 'test-model',
      temperature: options?.temperature ?? 0.7,
      maxTokens: options?.maxTokens ?? 100,
    },
    metadata: {
      requestId: `test-${Date.now()}`,
      timestamp: Date.now(),
    },
  };
}

/**
 * Extract text from response
 */
export function extractTextFromResponse(response: IRChatResponse): string {
  if (!Array.isArray(response.message.content)) {
    return '';
  }
  const textContent = response.message.content.filter((c: MessageContent) => c.type === 'text');
  return textContent.map((c: MessageContent) => (c.type === 'text' ? c.text : '')).join('');
}

/**
 * Extract tool uses from response
 */
export function extractToolUsesFromResponse(response: IRChatResponse): Array<{
  id: string;
  name: string;
  input: unknown;
}> {
  if (!Array.isArray(response.message.content)) {
    return [];
  }
  return response.message.content
    .filter((c: MessageContent) => c.type === 'tool_use')
    .map((c: MessageContent) => {
      if (c.type === 'tool_use') {
        return {
          id: c.id,
          name: c.name,
          input: c.input,
        };
      }
      return null!;
    })
    .filter(Boolean);
}

/**
 * Accumulate text from stream chunks
 */
export async function accumulateStreamText(stream: AsyncIterable<IRStreamChunk>): Promise<string> {
  let text = '';

  for await (const chunk of stream) {
    if (chunk.type === 'content' && chunk.delta) {
      text += chunk.delta;
    }
  }

  return text;
}

/**
 * Count tokens in text (rough estimate)
 */
export function estimateTokens(text: string): number {
  // Rough estimate: ~4 characters per token
  return Math.ceil(text.length / 4);
}

/**
 * Assert that usage statistics are reasonable
 */
export function assertReasonableUsage(response: IRChatResponse): void {
  const { usage } = response;
  check(isPresent(usage), 'Response must have usage statistics');
  const { promptTokens, completionTokens, totalTokens } = usage!;
  check(
    [promptTokens, completionTokens, totalTokens].every((count) => typeof count === 'number'),
    `The token counts of \`usage\` are not all numbers: ${JSON.stringify(usage)}`
  );
  check(promptTokens > 0, `\`usage.promptTokens\` is ${promptTokens}`);
  check(completionTokens > 0, `\`usage.completionTokens\` is ${completionTokens}`);
  check(
    totalTokens === promptTokens + completionTokens,
    `\`usage.totalTokens\` is ${totalTokens}, not ${promptTokens} + ${completionTokens}`
  );
  check(totalTokens < 1000000, `\`usage.totalTokens\` is ${totalTokens}, a million or more`);
}
