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
 *   that stops in the middle of an event: its last line has no line break and is neither a
 *   whole event nor a comment, an id or a retry time, or it names an event that never came
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<StreamEvent | string, void, undefined> {
  let ended = false;
  let unfinished = false;
  const onUnfinished = (): void => void (unfinished = true);
  /** Whether an event is missing after what was read. */
  let cut = false;
  for await (const line of readLines(body, { onUnfinished })) {
    if (line.startsWith('event:')) {
      cut = true;
    } else if (!line || line.startsWith('data:')) {
      cut = false;
    }
    cut ||= unfinished && line.trim() !== '' && !/^(:|id:|retry:)/.test(line);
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
      continue;
    }
    cut = false;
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
  if (cut && !ended) {
    throw new Error('The answer was cut off');
  }
}

function geminiText(parts: unknown): string | undefined {
  return Array.isArray(parts)
    ? parts.map((part?: StreamEvent | null) => (part?.thought ? '' : (part?.text ?? ''))).join('')
    : undefined;
}

/**
 * The texts of the events of an answer. A server of your own has the text in a field of
 * its own, which `ownText` reads. The first text decides whether the answer uses that, or
 * the format of one of our frontends, and only that is read from then on: the last event
 * can have the whole answer again, in the other one.
 */
export async function* readTexts(
  body: ReadableStream<Uint8Array>,
  ownText: (event: StreamEvent) => unknown
): AsyncGenerator<string, void, undefined> {
  let isOwn: boolean | undefined;
  for await (const event of readEvents(body)) {
    const own = typeof event === 'string' ? undefined : ownText(event);
    const hasOwn = typeof own === 'string' && own !== '';
    const text = (isOwn ?? hasOwn) ? (hasOwn ? own : '') : textOf(event);
    if (text) {
      isOwn ??= hasOwn;
      yield text;
    }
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
    geminiText(event.candidates?.[0]?.content?.parts) ??
    (event.type === undefined ? event.message?.content : undefined) ?? // Ollama, chat
    event.response; // Ollama, generate
  return typeof text === 'string' ? text : '';
}
