/**
 * The events of a streamed answer, for the hooks.
 *
 * @module
 */

import { readLines } from '@johnhenry/aimatey-utils';

/** An event of a stream. Its fields depend on the server. */
export type StreamEvent = Record<string, any>;

/** The message of an event that says that the answer failed. */
function errorOf(event: StreamEvent): string | undefined {
  // Mistral: `{"object":"error","message":...}`; the others have an `error`.
  const error = event.object === 'error' ? event : event.error;
  if (!error) {
    return undefined;
  }
  const message = typeof error === 'string' ? error : error.message;
  return typeof message === 'string' && message ? message : 'The answer failed';
}

/**
 * Read the events of a body: server-sent events (`data: <json>`), or one JSON object per
 * line, as Ollama sends them. Data that is not JSON is skipped, and so is all after
 * `[DONE]`.
 *
 * @throws {Error} At an event that says that the answer failed, and at the end of a body
 *   that stops in the middle of an event
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<StreamEvent | string, void, undefined> {
  let ended = false;
  /** Whether the last line was the start of an event. */
  let cut = false;
  for await (const line of readLines(body)) {
    cut = false;
    const data = line.startsWith('data:') ? line.slice(5).trim() : line.startsWith('{') ? line : '';
    // The rest is read, not cut off: a server could take that for a client that left.
    ended ||= data === '[DONE]';
    if (ended || !data) {
      continue;
    }

    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      cut = data.startsWith('{');
      continue;
    }
    if (typeof event === 'string') {
      yield event;
    } else if (event && typeof event === 'object') {
      const message = errorOf(event);
      if (message !== undefined) {
        throw new Error(message);
      }
      yield event;
    }
  }
  if (cut) {
    throw new Error('The answer was cut off');
  }
}

/** The text that an event adds to the answer, in the format of any of our frontends. */
export function textOf(event: StreamEvent | string): string {
  if (typeof event === 'string') {
    return event; // Chrome AI
  }
  const text: unknown =
    event.choices?.[0]?.delta?.content ?? // OpenAI, Mistral
    (event.type === 'content' ? event.delta : undefined) ?? // Generic
    (event.type === 'content_block_delta' ? event.delta?.text : undefined) ?? // Anthropic
    event.candidates?.[0]?.content?.parts // Gemini
      ?.map((part: StreamEvent) => (part.thought ? '' : (part.text ?? '')))
      .join('') ??
    (event.type === undefined ? event.message?.content : undefined) ?? // Ollama, chat
    event.response; // Ollama, generate
  return typeof text === 'string' ? text : '';
}
