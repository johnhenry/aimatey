/**
 * A client cannot end the process of a server with a message, an origin or a bad frame.
 *
 * The server runs in a process of its own with the real `ws`, because an error in one of its
 * listeners ends the process.
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { afterEach, describe, expect, it } from 'vitest';

const root = new URL('../../', import.meta.url);

interface Client extends NodeJS.EventEmitter {
  send(data: string): void;
  terminate(): void;
}
const { WebSocket } = createRequire(import.meta.url)('ws') as {
  WebSocket: new (url: string, options: { headers: Record<string, string> }) => Client;
};

let server: ChildProcess | undefined;
afterEach(() => {
  server?.kill();
});

/** Start a server with these options (as code), and return its port. */
async function start(options: string): Promise<number> {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import http from 'node:http';
       import { WebSocketServer } from 'ws';
       import { attachWebSocketServer } from './packages/http/dist/esm/websocket/index.js';
       const server = http.createServer();
       const bridge = { async *chatStream() { yield { answer: 1 }; } };
       attachWebSocketServer(new WebSocketServer({ server }), bridge, { heartbeatMs: 0, ${options} });
       server.listen(0, '127.0.0.1', () => console.log(server.address().port));`,
    ],
    { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }
  );
  server = child;
  const lines = createInterface({ input: child.stdout });
  const [port] = (await once(lines, 'line')) as [string];
  return Number(port);
}

/** Connect, call `act`, and give the first message or the code with which it was closed. */
async function connect(
  port: number,
  headers: Record<string, string>,
  act: (client: Client) => void = () => {}
): Promise<Record<string, unknown> | number> {
  const client = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  client.on('error', () => {});
  client.on('open', () => act(client));
  try {
    return await new Promise((resolve) => {
      client.on('message', (data) => resolve(JSON.parse(String(data)) as Record<string, unknown>));
      client.on('close', (code: number) => resolve(code));
    });
  } finally {
    client.terminate();
  }
}

/** Whether the server still streams an answer. */
const works = async (port: number): Promise<boolean> => {
  const answer = await connect(port, {}, (client) =>
    client.send(JSON.stringify({ type: 'chat', id: 'x', request: {} }))
  );
  return typeof answer === 'object' && answer.type === 'start';
};

const deep = (levels: number): string => '['.repeat(levels) + ']'.repeat(levels);

describe('a WebSocket server stays alive', () => {
  it('with messages that are not what it expects', async () => {
    const port = await start('');
    for (const message of [
      'null',
      ' null ',
      '1',
      '"x"',
      '[]',
      '{}',
      '{',
      '{"type":null}',
      '{"type":{}}',
      '{"type":{"toString":null}}',
      '{"type":{"toString":1,"valueOf":1}}',
      '{"type":[{"toString":null}]}',
      `{"type":${deep(10_000)}}`,
      '{"type":"unknown"}',
      '{"type":"chat"}',
      '{"type":"chat","id":{"toString":null},"request":{}}',
    ]) {
      const answer = await connect(port, {}, (client) => client.send(message));
      expect(answer, message.slice(0, 60)).toMatchObject({ type: 'error', id: null });
    }
    expect(await works(port)).toBe(true);
  });

  it.each([
    ['throws', '(origin) => new URL(origin).hostname.endsWith(".good.example")'],
    ['rejects', 'async (origin) => new URL(origin).hostname.endsWith(".good.example")'],
  ])('with an origin function that %s', async (_what, allowed) => {
    const port = await start(`allowedOrigins: ${allowed}`);
    expect(await connect(port, { origin: 'null' })).toBe(1008);
    expect(await connect(port, { origin: 'garbage' })).toBe(1008);
    expect(await works(port)).toBe(true);
  });

  it.each([
    ['throws', '() => { throw new Error("app"); }'],
    ['rejects', 'async () => { throw new Error("app"); }'],
  ])('with an onError that %s', async (_what, onError) => {
    const port = await start(`onError: ${onError}`);
    expect(await connect(port, { origin: 'https://other.example' })).toBe(1008);
    expect(await works(port)).toBe(true);
  });
});
