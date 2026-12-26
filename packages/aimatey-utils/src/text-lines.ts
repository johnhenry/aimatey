/**
 * Text and lines of a streamed body
 *
 * For code that also runs in a browser: only web standards, no provider in it.
 *
 * @module
 */

/**
 * The text of a body, piece by piece as it arrives. A character that is cut between
 * two pieces comes whole, with the second one.
 */
export async function* readText(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (text) {
        yield text;
      }
      if (done) {
        return;
      }
    }
  } finally {
    // Stops the source when the consumer stops early; no effect after the end.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/**
 * The lines of a body, without their line breaks (`\n` or `\r\n`). The pieces in which
 * the network delivers a body can end anywhere, so a line is only yielded when its line
 * break has arrived, or at the end of the body. A `\r` alone is not a line break here.
 *
 * @param onUnfinished Called just before a last line that has no line break. It can be
 *   whole, or cut off anywhere
 *
 * @example
 * ```typescript
 * for await (const line of readLines(response.body)) {
 *   if (line.startsWith('data:')) handle(line.slice(5).trim());
 * }
 * ```
 */
export async function* readLines(
  body: ReadableStream<Uint8Array>,
  { onUnfinished }: { onUnfinished?: () => void } = {}
): AsyncGenerator<string, void, undefined> {
  /** The start of a line whose end has not arrived. */
  let parts: string[] = [];
  const line = (): string => {
    const text = parts.join('');
    parts = [];
    return text.endsWith('\r') ? text.slice(0, -1) : text;
  };

  for await (const text of readText(body)) {
    const [head = '', ...rest] = text.split('\n');
    parts.push(head);
    for (const next of rest) {
      yield line();
      parts.push(next);
    }
  }
  const last = line();
  if (last) {
    onUnfinished?.();
    yield last;
  }
}
