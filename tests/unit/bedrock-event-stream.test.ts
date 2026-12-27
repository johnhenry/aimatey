/**
 * Bedrock's `ConverseStream` answers with binary messages (#387).
 * https://smithy.io/2.0/aws/amazon-eventstream.html
 */

import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import type { IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';
import { EventStreamDecoder } from '../../packages/backend/src/event-stream.js';

/**
 * An answer that AWS's own `@smithy/eventstream-codec` 4.5.2 encoded: `messageStart`,
 * a `contentBlockDelta` with a header of every type, `messageStop` and `metadata`.
 */
const encodedByAWS = Uint8Array.from(
  atob(
    'AAAAdgAAAFKW1freCzpldmVudC10eXBlBwAMbWVzc2FnZVN0YXJ0DTpjb250ZW50LXR5cGUHABBhcHBsaWNhdGlv' +
      'bi9qc29uDTptZXNzYWdlLXR5cGUHAAVldmVudHsicm9sZSI6ImFzc2lzdGFudCJ9b6jFmQAAAMQAAAB9VwOc8wFh' +
      'AAFiAQFjAv8BZAP//gFlBAAAAAMBZgUAAAAAAAAABAFnBgADAQIDAWgIAAAAAAAAAAUBaQkBI0VniavN7wEjRWeJ' +
      'q83vCzpldmVudC10eXBlBwARY29udGVudEJsb2NrRGVsdGENOm1lc3NhZ2UtdHlwZQcABWV2ZW50eyJjb250ZW50' +
      'QmxvY2tJbmRleCI6MCwiZGVsdGEiOnsidGV4dCI6Ikdyw7zDn2Ug8J+RiyJ9faoECqcAAAB6AAAAUcosRmULOmV2' +
      'ZW50LXR5cGUHAAttZXNzYWdlU3RvcA06Y29udGVudC10eXBlBwAQYXBwbGljYXRpb24vanNvbg06bWVzc2FnZS10' +
      'eXBlBwAFZXZlbnR7InN0b3BSZWFzb24iOiJlbmRfdHVybiJ9X78J/AAAALQAAABOEQEdKgs6ZXZlbnQtdHlwZQcA' +
      'CG1ldGFkYXRhDTpjb250ZW50LXR5cGUHABBhcHBsaWNhdGlvbi9qc29uDTptZXNzYWdlLXR5cGUHAAVldmVudHsi' +
      'bWV0cmljcyI6eyJsYXRlbmN5TXMiOjV9LCJ1c2FnZSI6eyJpbnB1dFRva2VucyI6Mywib3V0cHV0VG9rZW5zIjo0' +
      'LCJ0b3RhbFRva2VucyI6N3193zzBAg=='
  ),
  (char) => char.charCodeAt(0)
);

const bytes = (text: string) => new TextEncoder().encode(text);

/** One message, whose headers are strings. */
function message(headers: Record<string, string>, payload: unknown = ''): Uint8Array {
  const head = Buffer.concat(
    Object.entries(headers).map(([name, value]) => {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(bytes(value).length);
      return Buffer.concat([
        Buffer.from([name.length]),
        bytes(name),
        Buffer.from([7]),
        length,
        bytes(value),
      ]);
    })
  );
  const body = bytes(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const result = Buffer.alloc(16 + head.length + body.length);
  result.writeUInt32BE(result.length, 0);
  result.writeUInt32BE(head.length, 4);
  result.writeUInt32BE(crc32(result.subarray(0, 8)), 8);
  result.set(head, 12);
  result.set(body, 12 + head.length);
  result.writeUInt32BE(crc32(result.subarray(0, -4)), result.length - 4);
  return new Uint8Array(result);
}

const event = (type: string, payload: unknown) =>
  message(
    { ':event-type': type, ':content-type': 'application/json', ':message-type': 'event' },
    payload
  );
const exception = (type: string, payload: unknown = { message: 'Busy' }) =>
  message({ ':exception-type': type, ':message-type': 'exception' }, payload);

const start = event('messageStart', { role: 'assistant' });
const text = (value: string) =>
  event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: value }, p: 'abcd' });
const stop = (stopReason = 'end_turn') => event('messageStop', { stopReason });
const metadata = event('metadata', {
  metrics: { latencyMs: 5 },
  usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
});
const usage = { promptTokens: 3, completionTokens: 4, totalTokens: 7 };

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'm' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

interface Answer {
  parts: Uint8Array[];
  type?: string | null;
  /** What happens after the parts: the body ends, breaks, or stays open. */
  then?: 'end' | 'break' | 'wait';
}

const secret = 'my-secret-value-0123456789';

async function stream({
  parts,
  type = 'application/vnd.amazon.eventstream',
  then = 'end',
}: Answer) {
  const rest = [...parts];
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = rest.shift();
      if (part) controller.enqueue(part);
      else if (then === 'end') controller.close();
      else if (then === 'break') controller.error(new TypeError('terminated'));
      else return new Promise(() => {});
    },
  });
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(body, { headers: type === null ? {} : { 'content-type': type } })
  );
  const backend = new AWSBedrockBackendAdapter({
    awsAccessKeyId: 'a',
    awsSecretAccessKey: secret,
    headers: { 'x-token': secret },
  });
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request)) chunks.push(chunk);
  expect(chunks.filter(({ type }) => type === 'done' || type === 'error')).toHaveLength(1);
  expect(chunks.map(({ sequence }) => sequence)).toEqual(chunks.map((_, i) => i));
  return {
    text: chunks.map((chunk) => (chunk.type === 'content' ? chunk.delta : '')).join(''),
    last: chunks.at(-1)!,
  };
}

const lastError = async (answer: Answer) => {
  const { last } = await stream(answer);
  if (last.type !== 'error') throw new Error(`ended in ${last.type}`);
  return last.error;
};

const inPartsOf = (size: number, whole: Uint8Array) =>
  Array.from({ length: Math.ceil(whole.length / size) }, (_, i) =>
    whole.slice(i * size, (i + 1) * size)
  );

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('asks for an event stream', async () => {
  await stream({ parts: [encodedByAWS] });
  const [, init] = vi.mocked(globalThis.fetch).mock.calls[0]!;
  expect(new Headers(init!.headers).get('accept')).toBe('application/vnd.amazon.eventstream');
});

describe('a complete answer', () => {
  it.each([1, 2, 7, 11, 12, 13, 100, 10_000])('is read in parts of %i bytes', async (size) => {
    const { text, last } = await stream({ parts: inPartsOf(size, encodedByAWS) });
    expect(text).toBe('Grüße 👋');
    expect(last).toEqual({
      type: 'done',
      sequence: 2,
      finishReason: 'stop',
      message: { role: 'assistant', content: 'Grüße 👋' },
      usage,
    });
  });

  it('is read when split in two at any byte', () => {
    const count = (decoder: EventStreamDecoder, part: Uint8Array) => [...decoder.push(part)].length;
    for (let at = 0; at <= encodedByAWS.length; at++) {
      const decoder = new EventStreamDecoder();
      const messages =
        count(decoder, encodedByAWS.slice(0, at)) + count(decoder, encodedByAWS.slice(at));
      expect([messages, decoder.incomplete]).toEqual([4, false]);
    }
  });

  it('is read when the content type is missing or has parameters', async () => {
    for (const type of [
      null,
      'Application/vnd.amazon.eventstream; v=1',
      'application/octet-stream',
    ]) {
      expect((await stream({ parts: [encodedByAWS], type })).last.type).toBe('done');
    }
  });

  it('has no usage when the body ends without metadata', async () => {
    const { last } = await stream({ parts: [start, text('Hi'), stop('max_tokens')] });
    expect(last).toMatchObject({ type: 'done', finishReason: 'length' });
    expect(last).not.toHaveProperty('usage');
    expect(last).not.toHaveProperty('interrupted');
  });

  it('skips events and messages that are not known', async () => {
    const parts = [
      event('a_new_event', { a: 1 }),
      message({ ':message-type': 'a_new_type' }, 'not JSON'),
      event('contentBlockDelta', { delta: { reasoningContent: { text: 'hm' } } }),
      encodedByAWS,
    ];
    expect((await stream({ parts })).last.type).toBe('done');
  });

  it('is done when only the end is lost', async () => {
    const cases: Answer[] = [
      { parts: [text('Hi'), stop()], then: 'break' },
      { parts: [text('Hi'), stop(), metadata.slice(0, 20)] },
      { parts: [text('Hi'), stop(), exception('internalServerException')] },
      { parts: [text('Hi'), stop(), new Uint8Array(20)] },
    ];
    for (const answer of cases) {
      expect((await stream(answer)).last).toMatchObject({
        type: 'done',
        interrupted: { code: expect.any(String), message: expect.any(String) },
      });
    }
  });

  it('is not kept waiting by a server that does not end the body', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const result = stream({ parts: [text('Hi'), stop()], then: 'wait' });
    // Signing the request takes real time.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await result).last).toMatchObject({ type: 'done', interrupted: {} });
  });
});

describe('an answer that is not complete', () => {
  it.each<[string, Answer]>([
    ['ends without messageStop', { parts: [start, text('Hi')] }],
    ['ends inside a message', { parts: [text('Hi'), stop().slice(0, -1)] }],
    ['goes on after messageStop', { parts: [text('H'), stop(), text('i')] }],
    ['has a wrong stop reason', { parts: [text('Hi'), stop('malformed_model_output'), metadata] }],
  ])('%s', async (_, answer) => {
    expect(await lastError(answer)).toMatchObject({
      code: 'STREAM_INTERRUPTED',
      details: { retryable: true, partialLength: 2 },
    });
  });

  it('loses the connection', async () => {
    expect(await lastError({ parts: [text('Hi')], then: 'break' })).toMatchObject({
      message: 'terminated',
    });
  });

  it('has a changed byte anywhere', async () => {
    const good = text('Hi');
    for (let at = 0; at < good.length; at++) {
      const bad = good.slice();
      bad[at]! ^= 0x01;
      const { text: received, last } = await stream({ parts: [text('A'), bad, stop(), metadata] });
      expect([received, last.type]).toEqual(['A', 'error']);
      expect(last).toMatchObject({ error: { code: 'STREAM_INTERRUPTED' } });
    }
  });

  it('has lengths that cannot be right', async () => {
    const withLengths = (total: number, headers: number) => {
      const prelude = Buffer.alloc(16);
      prelude.writeUInt32BE(total, 0);
      prelude.writeUInt32BE(headers, 4);
      prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8);
      return new Uint8Array(prelude);
    };
    // Refused at once, although the body stays open.
    const read = (total: number, headers: number) =>
      lastError({ parts: [withLengths(total, headers)], then: 'wait' });
    expect((await read(0xffffffff, 0)).message).toContain('too long');
    expect((await read(33 * 1024 * 1024, 10)).message).toContain('too long');
    expect((await read(0, 0)).message).toContain('do not fit');
    expect((await read(20, 5)).message).toContain('do not fit');
  });

  it('has a header that does not fit', async () => {
    const bad = Buffer.from(message({ a: 'bc' }));
    bad[12 + 2 + 2] = 9;
    bad.writeUInt32BE(crc32(bad.subarray(0, -4)), bad.length - 4);
    expect((await lastError({ parts: [bad] })).message).toContain('a header is cut off');
  });
});

describe('an error inside the stream', () => {
  it.each<[string, number, boolean, string?]>([
    ['throttlingException', 429, true, 'RATE_LIMIT_EXCEEDED'],
    ['internalServerException', 500, true],
    ['serviceUnavailableException', 503, true],
    ['modelStreamErrorException', 424, true],
    ['validationException', 400, false, 'INVALID_REQUEST'],
  ])('%s', async (type, statusCode, retryable, code = 'PROVIDER_ERROR') => {
    for (const answer of [
      { parts: [text('Hi'), exception(type)] },
      { parts: [bytes(`${JSON.stringify({ [type]: { message: 'Busy' } })}`)], type: 'text/plain' },
    ]) {
      expect(await lastError(answer)).toMatchObject({
        code,
        message: `aws-bedrock-backend stream error: ${type}: Busy`,
        details: { statusCode, retryable },
      });
    }
  });

  it('that is not modeled, or not known', async () => {
    const headers = { ':message-type': 'error', ':error-message': 'Busy' };
    expect(
      await lastError({ parts: [message({ ...headers, ':error-code': 'InternalFailure' })] })
    ).toMatchObject({
      message: expect.stringContaining('InternalFailure: Busy'),
      details: { retryable: true, statusCode: 500 },
    });
    expect(await lastError({ parts: [exception('newException')] })).toMatchObject({
      message: expect.stringContaining('newException: Busy'),
      details: { retryable: false },
    });
  });

  it.each([
    ['', 'validationException'],
    ['<html>', 'validationException: <html>'],
  ])('with the payload "%s", which is not JSON, has its name and status', async (payload, text) => {
    expect(await lastError({ parts: [exception('validationException', payload)] })).toMatchObject({
      code: 'INVALID_REQUEST',
      message: `aws-bedrock-backend stream error: ${text}`,
      details: { statusCode: 400, retryable: false },
    });
    expect(await lastError({ parts: [exception('throttlingException', payload)] })).toMatchObject({
      details: { statusCode: 429, retryable: true },
    });
  });

  it('does not show a secret of the request', async () => {
    const parts = [exception('validationException', { message: `bad ${secret}` })];
    expect(JSON.stringify(await lastError({ parts }))).not.toContain(secret);
  });
});

describe('lines of JSON from a proxy', () => {
  const lines = (...values: object[]) =>
    bytes(values.map((value) => JSON.stringify(value)).join('\n'));
  const type = 'application/x-ndjson';

  it('are read with the usage, and without a last line break', async () => {
    const whole = lines(
      { contentBlockDelta: { delta: { text: 'Grüße' } } },
      { messageStop: { stopReason: 'end_turn' } },
      { metadata: { usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } } }
    );
    for (const size of [1, 1000]) {
      expect(await stream({ parts: inPartsOf(size, whole), type })).toMatchObject({
        text: 'Grüße',
        last: { type: 'done', usage },
      });
    }
  });

  it.each([null, 'application/octet-stream', 'text/plain'])(
    'are told from binary messages by the first byte (content type %s)',
    async (type) => {
      const whole = lines(
        { contentBlockDelta: { delta: { text: 'Hi' } } },
        { messageStop: { stopReason: 'end_turn' } }
      );
      const answers: Uint8Array[][] = [
        [whole],
        [new Uint8Array(0), ...inPartsOf(1, whole)],
        [bytes('\r\n '), whole],
      ];
      for (const parts of answers) {
        expect(await stream({ parts, type })).toMatchObject({ text: 'Hi', last: { type: 'done' } });
      }
      for (const parts of [[encodedByAWS], [new Uint8Array(0), ...inPartsOf(1, encodedByAWS)]]) {
        expect((await stream({ parts, type })).last).toMatchObject({ type: 'done', usage });
      }
    }
  );

  it('that end without messageStop are an error', async () => {
    const parts = [lines({ contentBlockDelta: { delta: { text: 'Hi' } } })];
    expect(await lastError({ parts, type })).toMatchObject({ code: 'STREAM_INTERRUPTED' });
  });
});

it('a message whose payload is not JSON ends the stream, one without a payload does not', async () => {
  const bad = event('contentBlockDelta', '{"delta":');
  expect(
    await lastError({ parts: [start, text('Hi'), bad, text('!'), stop(), metadata] })
  ).toMatchObject({ code: 'STREAM_PARSE_ERROR', details: { data: '{"delta":' } });
  const empty = event('contentBlockDelta', '');
  const { text: answer, last } = await stream({
    parts: [start, text('Hi'), empty, stop(), metadata],
  });
  expect(answer).toBe('Hi');
  expect(last.type).toBe('done');
});
