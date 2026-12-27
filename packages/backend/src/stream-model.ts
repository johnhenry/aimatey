/**
 * The model that a provider names in a stream.
 *
 * Internal to the package: not exported from the index.
 *
 * @module
 */

import { redactorOf, withRedactorOf } from './safe-fetch.js';

interface Body {
  getReader(): ReadableStreamDefaultReader<Uint8Array>;
}

type Named = { model?: unknown; modelVersion?: unknown } | null;

/** Lines of an event stream without data. */
const NO_DATA = /^(?::|event:|id:|retry:|\s*$)/;

/**
 * Read `body` up to the first event, for the model in it: the `start` chunk is the only place for
 * it that every client reads. The events are JSON, one on a line, with or without `data:`.
 *
 * Takes nothing away: the returned `body` gives everything from the beginning, and also the error
 * of a read that failed.
 *
 * @throws The reason of `signal`, when it is aborted by then. A `start` chunk after that would
 * look like a backend that works: a router stops there and never gets to the error.
 */
export async function peekModel(
  body: Body,
  signal: AbortSignal | undefined
): Promise<{ model: string | undefined; body: Body }> {
  const redactor = redactorOf(body);
  const reader = body.getReader();
  const reads: ReturnType<typeof reader.read>[] = [];
  const decoder = new TextDecoder();
  let rest = '';
  let model: string | undefined;

  /** Whether the line settles it. Azure OpenAI has an event with an empty model before the first. */
  const settles = (line: string): boolean => {
    if (NO_DATA.test(line)) {
      return false;
    }
    try {
      const event = JSON.parse(line.replace(/^data:/, '')) as Named;
      const name = event?.model ?? event?.modelVersion;
      model = typeof name === 'string' && name !== '' ? redactor.text(name) : undefined;
      return name !== '';
    } catch {
      return true;
    }
  };

  for (let settled = false; !settled; ) {
    const read = reader.read();
    reads.push(read);
    const result = await read.catch(() => undefined);
    if (!result || result.done) {
      break;
    }
    const lines = (rest + decoder.decode(result.value, { stream: true })).split(/\r\n|\n|\r/);
    rest = lines.pop() ?? '';
    settled = lines.some(settles);
  }

  signal?.throwIfAborted();

  const replay = {
    read: () => reads.shift() ?? reader.read(),
    cancel: (reason?: unknown) => reader.cancel(reason),
    releaseLock: () => reader.releaseLock(),
    get closed() {
      return reader.closed;
    },
  } as ReadableStreamDefaultReader<Uint8Array>;
  return { model, body: withRedactorOf({ getReader: () => replay }, body) };
}
