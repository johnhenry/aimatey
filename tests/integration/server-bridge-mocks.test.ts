import { describe, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { CoreHTTPHandler } from '@johnhenry/aimatey-http-core';
import { createWebSocketHandler } from '@johnhenry/aimatey-http/websocket';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';

vi.mock('@johnhenry/aimatey-core');

/** Every property is a function, as in the deep mocks of some libraries. */
const deepMock = (): object =>
  new Proxy({}, { get: (own, name) => Reflect.get(own, name) ?? vi.fn(() => deepMock()) });

class OwnBridge {
  async chat() {}
  async *chatStream() {}
  enrichRequest() {}
}

describe('the handlers take a bridge that is not from an older version', () => {
  it.each([
    ['an automock', () => new Bridge(undefined as never, undefined as never)],
    ['a stub of the prototype', () => Object.create(Bridge.prototype) as object],
    ['a deep mock', deepMock],
    ['an own class with enrichRequest()', () => new OwnBridge()],
    ['a plain object', () => ({ chat: vi.fn(), enrichRequest: vi.fn() })],
  ])('%s', (_name, make) => {
    const bridge = make() as Bridge;
    expect(() => new CoreHTTPHandler({ bridge })).not.toThrow();
    expect(() => createWebSocketHandler(bridge)).not.toThrow();
    expect(() => createChatHandler({ bridge, toRequest: () => ({}) })).not.toThrow();
  });
});
