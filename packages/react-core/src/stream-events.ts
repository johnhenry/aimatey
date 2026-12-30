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
 * The formats that always have an end: an event that only this format has, and one that ends the
 * answer. A server that writes `{ content }` or `choices` by hand need not send any end.
 */
const FORMATS: ReadonlyArray<{
  shows: (event: StreamEvent) => boolean;
  ends: (event: StreamEvent) => boolean;
}> = [
  {
    // Anthropic. Others can have an event of this name too, with another end.
    shows: (event) => event.type === 'message_start' && event.message?.type === 'message',
    ends: (event) =>
      event.type === 'message_stop' ||
      (event.type === 'message_delta' && Boolean(event.delta?.stop_reason)),
  },
  {
    // OpenAI, Mistral. `[DONE]` is an end too.
    shows: (event) => event.object === 'chat.completion.chunk',
    ends: (event) =>
      Array.isArray(event.choices) &&
      event.choices.some((choice?: StreamEvent | null) => choice?.finish_reason),
  },
  {
    // Ollama
    shows: (event) =>
      event.done === false && (Boolean(event.message) || typeof event.response === 'string'),
    ends: (event) => event.done === true,
  },
  {
    // Generic. Others have a `start` too, but no `sequence`.
    shows: (event) => event.type === 'start' && typeof event.sequence === 'number',
    ends: (event) => event.type === 'done',
  },
];

/** How long a server may take to close the connection after `[DONE]`. */
const CLOSE_MS = 1000;

/**
 * Read what comes after `[DONE]` without anybody waiting for it. A server could take a
 * connection that is closed at once for a client that left.
 */
async function drain(lines: AsyncIterator<string>, request: AbortController): Promise<void> {
  const timer = setTimeout(() => request.abort(), CLOSE_MS);
  try {
    let end;
    do {
      end = (await lines.next()).done;
    } while (!end);
  } catch {
    // The answer was complete.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read the events of a body: server-sent events (`data: <json>`), or one JSON object per
 * line, as Ollama sends them. Data that is not JSON is skipped. `[DONE]` is the end, also
 * when the connection stays open.
 *
 * @param request Aborted when the connection is still open a second after `[DONE]`
 * @throws {Error} At an event that says that the answer failed, and at the end of a body
 *   that stops in the middle of an event: its last line has no line break and is neither a
 *   whole event nor a comment, an id or a retry time, or it names an event that never came.
 *   Also at the end of a body without the end that its format always has, see {@link FORMATS}
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
  request: AbortController
): AsyncGenerator<StreamEvent | string, void, undefined> {
  let unfinished = false;
  const onUnfinished = (): void => void (unfinished = true);
  /** Whether an event is missing after what was read. */
  let cut = false;
  /** The format that the stream has shown. */
  let format: (typeof FORMATS)[number] | undefined;
  let finished = false;
  const lines = readLines(body, { onUnfinished });
  let ended = false;
  try {
    for (;;) {
      const { done, value: line } = await lines.next();
      if (done) {
        break;
      }
      if (line.startsWith('event:')) {
        cut = true;
      } else if (!line || line.startsWith('data:')) {
        cut = false;
      }
      cut ||= unfinished && line.trim() !== '' && !/^(:|id:|retry:)/.test(line);
      const data = line.startsWith('data:')
        ? line.slice(5).trim()
        : line.startsWith('{')
          ? line
          : '';
      if (data === '[DONE]') {
        ended = true;
        void drain(lines, request);
        return;
      }
      if (!data) {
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
        format ??= FORMATS.find(({ shows }) => shows(event));
        finished ||= format?.ends(event) ?? false;
        yield event;
      }
    }
    if (cut || (format && !finished)) {
      throw new Error('The answer was cut off');
    }
  } finally {
    if (!ended) {
      // Stops the server when nobody reads on.
      await lines.return();
    }
  }
}

/**
 * Whether a message can have text of the answer. A server can also send the question back.
 * Any other role counts as the answer, because servers name it in many ways.
 */
export function isAnswer(message: StreamEvent | null | undefined): boolean {
  return message?.role !== 'user';
}

function geminiText(parts: unknown): string | undefined {
  return Array.isArray(parts)
    ? parts.map((part?: StreamEvent | null) => (part?.thought ? '' : (part?.text ?? ''))).join('')
    : undefined;
}

/**
 * The texts of the events of an answer. A server of your own has the text in a field of
 * its own, which `ownText` reads.
 *
 * The last event of an answer can have the whole text again, in the other format. So when
 * the own field was used once, no event is read in the format of our frontends any more,
 * and after a text in such a format, an own text that is all the text so far is skipped.
 */
export async function* readTexts(
  body: ReadableStream<Uint8Array>,
  ownText: (event: StreamEvent) => unknown,
  request: AbortController
): AsyncGenerator<string, void, undefined> {
  let isOwn = false;
  let shown = '';
  for await (const event of readEvents(body, request)) {
    const own = typeof event === 'string' || !isAnswer(event) ? undefined : ownText(event);
    let text = '';
    if (typeof own === 'string' && own) {
      if (!isOwn && own === shown) {
        continue;
      }
      isOwn = true;
      text = own;
    } else if (!isOwn) {
      text = textOf(event);
    }
    if (text) {
      shown += text;
      yield text;
    }
  }
}

/** The text that an event adds to the answer, in the format of any of our frontends. */
export function textOf(event: StreamEvent | string): string {
  if (typeof event === 'string') {
    return event; // Chrome AI
  }
  const choice = event.choices?.[0]?.delta;
  const candidate = event.candidates?.[0]?.content;
  if (![event, choice, candidate, event.message].every(isAnswer)) {
    return '';
  }
  const text: unknown =
    choice?.content ?? // OpenAI, Mistral
    (event.type === 'content' ? event.delta : undefined) ?? // Generic
    (event.type === 'content_block_delta' ? event.delta?.text : undefined) ?? // Anthropic
    geminiText(candidate?.parts) ??
    (event.type === undefined ? event.message?.content : undefined) ?? // Ollama, chat
    event.response; // Ollama, generate
  return typeof text === 'string' ? text : '';
}
