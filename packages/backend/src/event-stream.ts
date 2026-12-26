/**
 * Decoder for `application/vnd.amazon.eventstream`, the binary messages in which AWS
 * sends a stream. Internal to the package: not exported from the index.
 * https://smithy.io/2.0/aws/amazon-eventstream.html
 *
 * A message, with big-endian numbers: its length, the length of its headers, a CRC-32
 * of those two, the headers, the payload, and a CRC-32 of everything before it.
 *
 * @module
 */

export interface EventStreamMessage {
  /** The headers whose value is a string, such as `:event-type`. */
  readonly headers: ReadonlyMap<string, string>;
  readonly payload: Uint8Array;
}

/** The bytes are not a message, so what comes after them cannot be read either. */
export class CorruptEventStreamError extends Error {}

/** The two lengths and their CRC. */
const PRELUDE_LENGTH = 12;
const CRC_LENGTH = 4;

/**
 * A longer message is refused, so that a server cannot fill the memory. AWS sends at
 * most 24 MiB of payload and 128 KiB of headers.
 */
const MAX_MESSAGE_LENGTH = 32 * 1024 * 1024;

/** The length of a header value by its type; `undefined`: two bytes give the length. */
const VALUE_LENGTHS: ReadonlyArray<number | undefined> = [
  0, // true
  0, // false
  1, // byte
  2, // short
  4, // integer
  8, // long
  undefined, // bytes
  undefined, // string
  8, // timestamp
  16, // uuid
];
const STRING_TYPE = 7;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return crc;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]!;
  }
  return ~crc >>> 0;
}

const view = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const textDecoder = new TextDecoder();

function readHeaders(bytes: Uint8Array): Map<string, string> {
  const headers = new Map<string, string>();
  let position = 0;
  const take = (length: number): Uint8Array => {
    if (position + length > bytes.length) {
      throw new CorruptEventStreamError('a header is cut off');
    }
    return bytes.subarray(position, (position += length));
  };

  while (position < bytes.length) {
    const name = textDecoder.decode(take(take(1)[0]!));
    const type = take(1)[0]!;
    if (type >= VALUE_LENGTHS.length) {
      throw new CorruptEventStreamError('a header has an unknown type');
    }
    const value = take(VALUE_LENGTHS[type] ?? view(take(2)).getUint16(0));
    if (type === STRING_TYPE) {
      headers.set(name, textDecoder.decode(value));
    }
  }
  return headers;
}

/** Reads the messages of one stream, however its bytes are split. */
export class EventStreamDecoder {
  private buffer = new Uint8Array(0);
  /** The part of `buffer` that has bytes which were not read yet. */
  private start = 0;
  private end = 0;

  /** Whether the bytes so far end inside a message. */
  get incomplete(): boolean {
    return this.end > this.start;
  }

  /**
   * Add bytes, and read the messages that are complete now.
   *
   * @throws {CorruptEventStreamError} After the messages before the corrupt one.
   */
  *push(bytes: Uint8Array): Generator<EventStreamMessage, void, undefined> {
    this.append(bytes);
    for (;;) {
      const message = this.read();
      if (!message) {
        return;
      }
      yield message;
    }
  }

  private append(bytes: Uint8Array): void {
    const length = this.end - this.start;
    if (this.end + bytes.length > this.buffer.length) {
      // Twice the size, so that a long message in small parts is not copied for each part.
      const next = new Uint8Array(Math.max(1024, 2 * (length + bytes.length)));
      next.set(this.buffer.subarray(this.start, this.end));
      this.buffer = next;
      this.start = 0;
      this.end = length;
    }
    this.buffer.set(bytes, this.end);
    this.end += bytes.length;
  }

  private read(): EventStreamMessage | undefined {
    const available = this.buffer.subarray(this.start, this.end);
    if (available.length < PRELUDE_LENGTH) {
      return undefined;
    }
    const prelude = view(available);
    if (prelude.getUint32(8) !== crc32(available.subarray(0, 8))) {
      throw new CorruptEventStreamError('the checksum of the lengths of a message is wrong');
    }
    const length = prelude.getUint32(0);
    const headersEnd = PRELUDE_LENGTH + prelude.getUint32(4);
    const payloadEnd = length - CRC_LENGTH;
    if (headersEnd > payloadEnd) {
      throw new CorruptEventStreamError('the lengths of a message do not fit');
    }
    if (length > MAX_MESSAGE_LENGTH) {
      throw new CorruptEventStreamError('a message is too long');
    }
    if (available.length < length) {
      return undefined;
    }
    if (prelude.getUint32(payloadEnd) !== crc32(available.subarray(0, payloadEnd))) {
      throw new CorruptEventStreamError('the checksum of a message is wrong');
    }

    this.start += length;
    return {
      headers: readHeaders(available.subarray(PRELUDE_LENGTH, headersEnd)),
      // A copy: the buffer is used again.
      payload: available.slice(headersEnd, payloadEnd),
    };
  }
}
