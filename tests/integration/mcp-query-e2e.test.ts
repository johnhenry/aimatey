/**
 * @johnhenry/aimatey-mcp against a real @johnhenry/mcp-query `MCPClient` (#302).
 *
 * Nothing here is a fake of the MCP side. Two real servers built on the v2
 * MCP SDK are connected to one real `MCPClient`:
 *
 * - `calc`: an `McpServer` from `@modelcontextprotocol/server`, reached over
 *   the SDK's linked `InMemoryTransport` pair (classic 2025-11-25 handshake).
 * - `jobs`: mcp-query's `MockMCPServer` (`@johnhenry/mcp-query/testing`),
 *   itself an SDK server behind an in-process transport, negotiated at
 *   2026-07-28. It advertises the tasks extension, which a hand-built
 *   `McpServer` does not.
 *
 * Only the model is scripted: a backend that "calls" the tools, so the calls
 * travel Bridge.runTools -> mcpToolsToDefinitions -> MCPClient -> transport ->
 * server and the results travel back into the next model request.
 *
 * The compile-time half (an `MCPClient` is a `McpClientLike` with no cast)
 * is in tests/unit/mcp-query-types.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MCPClient } from '@johnhenry/mcp-query';
import { MockMCPServer } from '@johnhenry/mcp-query/testing';
import { InMemoryTransport, McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { McpTaskUnresolvedError, mcpToolsToDefinitions, runMcpTools } from '@johnhenry/aimatey-mcp';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRMessage,
  ToolResultContent,
} from '@johnhenry/aimatey-types';

// ============================================================================
// Scripted model
// ============================================================================

type Scripted = Partial<IRChatResponse>;

/** A backend that answers from a script, as in tests/unit/run-tools-hygiene.test.ts. */
function scriptedBackend(script: Scripted[]): BackendAdapter & { requests: IRChatRequest[] } {
  let call = 0;
  const requests: IRChatRequest[] = [];
  return {
    metadata: {
      name: 'scripted',
      version: '1.0.0',
      provider: 'Mock',
      capabilities: {
        streaming: false,
        multiModal: false,
        tools: true,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
      },
    },
    requests,
    fromIR: (request) => request,
    toIR: () => {
      throw new Error('unused');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock interface
    execute: async (request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> => {
      requests.push(request);
      call++;
      signal?.throwIfAborted();
      const scripted = script[Math.min(call - 1, script.length - 1)];
      return {
        message: { role: 'assistant', content: 'done' },
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        metadata: request.metadata,
        ...scripted,
      } as IRChatResponse;
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock generator interface
    executeStream: async function* () {
      throw new Error('unused');
    },
  };
}

/** The model asks for one tool call. */
const callsTool = (id: string, name: string, input: Record<string, unknown> = {}): Scripted => ({
  message: { role: 'assistant', content: [{ type: 'tool_use' as const, id, name, input }] },
  finishReason: 'tool_calls',
});

const answers = (text: string): Scripted => ({ message: { role: 'assistant', content: text } });

const makeBridge = (backend: BackendAdapter) => new Bridge(new OpenAIFrontendAdapter(), backend);

/** The tool results in a message list, in order. */
function toolResults(messages: readonly IRMessage[]): ToolResultContent[] {
  return messages.flatMap((message) =>
    typeof message.content === 'string'
      ? []
      : message.content.filter((block): block is ToolResultContent => block.type === 'tool_result')
  );
}

const resultText = (result: ToolResultContent | undefined): string =>
  result === undefined
    ? ''
    : typeof result.content === 'string'
      ? result.content
      : result.content.map((block) => block.text).join('');

/** The tool names the model was offered in a request. */
const offered = (request: IRChatRequest | undefined): string[] =>
  (request?.tools ?? []).map((tool) => tool.name).sort();

// ============================================================================
// Real servers
// ============================================================================

const ADD_INPUT = {
  type: 'object' as const,
  properties: { a: { type: 'number' as const }, b: { type: 'number' as const } },
  required: ['a', 'b'],
};
const ADD_OUTPUT = {
  type: 'object' as const,
  properties: { sum: { type: 'number' as const } },
  required: ['sum'],
};
const NO_INPUT = { type: 'object' as const, properties: {} };

interface CalcServer {
  readonly server: McpServer;
  /** `tools/call` requests that reached the server, by tool name. */
  readonly calls: string[];
  /** Resolves when the `slow` handler has started. */
  readonly slowStarted: Promise<void>;
  /** Resolves when the server tells the `slow` handler its request was cancelled. */
  readonly slowCancelled: Promise<void>;
}

/** A real `McpServer` (v2 SDK) with four tools. */
function createCalcServer(): CalcServer {
  const server = new McpServer({ name: 'calc', version: '1.0.0' });
  const calls: string[] = [];
  let markStarted!: () => void;
  let markCancelled!: () => void;
  const slowStarted = new Promise<void>((resolve) => (markStarted = resolve));
  const slowCancelled = new Promise<void>((resolve) => (markCancelled = resolve));

  server.registerTool(
    'add',
    {
      title: 'Add',
      description: 'Add two numbers',
      inputSchema: fromJsonSchema<{ a: number; b: number }>(ADD_INPUT),
      outputSchema: fromJsonSchema<{ sum: number }>(ADD_OUTPUT),
      annotations: { readOnlyHint: true },
    },
    ({ a, b }) => {
      calls.push('add');
      return {
        content: [{ type: 'text', text: `${a} + ${b} = ${a + b}` }],
        structuredContent: { sum: a + b },
      };
    }
  );

  server.registerTool(
    'echo',
    {
      description: 'Echo text back',
      inputSchema: fromJsonSchema<{ text: string }>({
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      }),
    },
    ({ text }) => {
      calls.push('echo');
      return { content: [{ type: 'text', text: `echo: ${text}` }] };
    }
  );

  server.registerTool(
    'wipe',
    {
      description: 'Delete everything',
      inputSchema: fromJsonSchema(NO_INPUT),
      annotations: { destructiveHint: true },
    },
    () => {
      calls.push('wipe');
      return { content: [{ type: 'text', text: 'wipe failed: disk is read-only' }], isError: true };
    }
  );

  server.registerTool(
    'slow',
    { description: 'Never finishes by itself', inputSchema: fromJsonSchema(NO_INPUT) },
    (_args, ctx) => {
      calls.push('slow');
      markStarted();
      return new Promise((_resolve, reject) => {
        ctx.mcpReq.signal.addEventListener('abort', () => {
          markCancelled();
          reject(new Error('cancelled'));
        });
      });
    }
  );

  return { server, calls, slowStarted, slowCancelled };
}

// ============================================================================
// Fixture: one MCPClient, two servers
// ============================================================================

let calc: CalcServer;
let jobs: MockMCPServer;
let client: MCPClient;

beforeEach(async () => {
  calc = createCalcServer();
  jobs = new MockMCPServer({
    tools: [
      {
        // Task-capable: answered with a task handle when the caller declares
        // the tasks extension on a 2026-07-28 connection.
        name: 'report',
        description: 'Build a report',
        inputSchema: {
          type: 'object',
          properties: { topic: { type: 'string' } },
          required: ['topic'],
        },
        task: true,
        taskDelayMs: 20,
        handler: (args) => ({
          content: [{ type: 'text', text: `report on ${String(args.topic)}` }],
        }),
      },
      {
        // Same name as calc's `add`, different behaviour: proves `server` routing.
        name: 'add',
        description: 'Queue an addition job',
        inputSchema: ADD_INPUT,
        handler: (args) => ({
          content: [{ type: 'text', text: `queued ${String(args.a)}+${String(args.b)}` }],
        }),
      },
    ],
  });

  client = new MCPClient({
    servers: {
      calc: {
        transport: () => {
          const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
          void calc.server.connect(serverSide);
          return clientSide;
        },
      },
      jobs: { transport: jobs.transport, versions: ['2026-07-28'] },
    },
  });
  await client.connect();
});

afterEach(async () => {
  await client.close();
  await calc.server.close();
  await jobs.close();
});

// ============================================================================
// Listing and schema conversion
// ============================================================================

describe('mcpToolsToDefinitions over a real MCPClient', () => {
  it('lists one server and converts each tool schema', async () => {
    const definitions = await mcpToolsToDefinitions(client, { server: 'calc' });

    expect(Object.keys(definitions).sort()).toEqual(['add', 'echo', 'slow', 'wipe']);

    const add = definitions.add;
    expect(add?.description).toBe('Add two numbers');
    // The JSON Schema the server declared arrives unchanged as IR parameters
    expect(add?.parameters).toMatchObject(ADD_INPUT);
    expect(add?.outputSchema).toMatchObject(ADD_OUTPUT);
    expect(add?.metadata).toMatchObject({
      mcp: { title: 'Add', annotations: { readOnlyHint: true }, outputSchema: ADD_OUTPUT },
    });

    expect(definitions.echo?.parameters).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    });
    expect(definitions.wipe?.metadata).toMatchObject({
      mcp: { annotations: { destructiveHint: true } },
    });
  });

  it('routes listing by server name', async () => {
    const definitions = await mcpToolsToDefinitions(client, { server: 'jobs' });

    expect(Object.keys(definitions).sort()).toEqual(['add', 'report']);
    expect(definitions.add?.description).toBe('Queue an addition job');
  });

  it('rejects for a server the client does not know', async () => {
    await expect(mcpToolsToDefinitions(client, { server: 'nope' })).rejects.toThrow(
      /unknown server "nope"/
    );
  });

  it('applies toolFilter to the real tool annotations', async () => {
    const definitions = await mcpToolsToDefinitions(client, {
      server: 'calc',
      toolFilter: (tool) => tool.annotations?.destructiveHint !== true,
    });

    expect(Object.keys(definitions).sort()).toEqual(['add', 'echo', 'slow']);
  });

  it('with no server, keeps unique names plain and qualifies a name two servers share', async () => {
    const definitions = await mcpToolsToDefinitions(client);

    // `add` is offered by both servers: each is exposed under its own qualified name
    expect(Object.keys(definitions).sort()).toEqual([
      'calc__add',
      'echo',
      'jobs__add',
      'report',
      'slow',
      'wipe',
    ]);
    expect(definitions.calc__add?.metadata).toMatchObject({
      mcp: { name: 'add', server: 'calc', title: 'Add' },
    });

    const ctx = { toolCallId: 'c1', messages: [] };
    await expect(definitions.echo?.execute({ text: 'hi' }, ctx)).resolves.toBe('echo: hi');
    // Each qualified tool reaches its own server, under its original name
    await expect(definitions.jobs__add?.execute({ a: 1, b: 2 }, ctx)).resolves.toBe('queued 1+2');
    await expect(definitions.calc__add?.execute({ a: 1, b: 2 }, ctx)).resolves.toEqual({ sum: 3 });
    expect(jobs.callLog).toEqual([{ name: 'add', args: { a: 1, b: 2 } }]);
    expect(calc.calls).toEqual(['echo', 'add']);
  });

  it('runs a qualified tool through the loop when no server is given', async () => {
    const backend = scriptedBackend([
      callsTool('t1', 'jobs__add', { a: 4, b: 5 }),
      answers('queued it'),
    ]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      prompt: 'Queue 4 + 5',
    });

    expect(result.status).toBe('completed');
    expect(resultText(toolResults(result.messages)[0])).toBe('queued 4+5');
    expect(jobs.callLog).toEqual([{ name: 'add', args: { a: 4, b: 5 } }]);
    expect(calc.calls).toEqual([]);
    expect(offered(backend.requests[0])).toEqual([
      'calc__add',
      'echo',
      'jobs__add',
      'report',
      'slow',
      'wipe',
    ]);
  });
});

// ============================================================================
// The tool loop
// ============================================================================

describe('runMcpTools through a Bridge and a real MCPClient', () => {
  it('runs a tool the model asks for and feeds the result back', async () => {
    const backend = scriptedBackend([
      callsTool('t1', 'echo', { text: 'ahoy' }),
      answers('The server said ahoy.'),
    ]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Say ahoy',
    });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('The server said ahoy.');
    expect(calc.calls).toEqual(['echo']);

    // The model was offered the server's tools, with their schemas
    expect(offered(backend.requests[0])).toEqual(['add', 'echo', 'slow', 'wipe']);
    expect(
      backend.requests[0]?.tools?.find((tool) => tool.name === 'add')?.parameters
    ).toMatchObject(ADD_INPUT);

    // ...and saw the tool result on its second turn
    const [fedBack] = toolResults(backend.requests[1]?.messages ?? []);
    expect(fedBack).toMatchObject({ toolUseId: 't1' });
    expect(fedBack?.isError).toBeFalsy();
    expect(resultText(fedBack)).toBe('echo: ahoy');
  });

  it('returns structuredContent for a tool that declares an outputSchema', async () => {
    const backend = scriptedBackend([callsTool('t1', 'add', { a: 2, b: 3 }), answers('5')]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Add 2 and 3',
    });

    expect(result.text).toBe('5');
    const [fedBack] = toolResults(result.messages);
    expect(fedBack?.isError).toBeFalsy();
    expect(JSON.parse(resultText(fedBack))).toEqual({ sum: 5 });
  });

  it('sends the same tool name to the server it was asked to use', async () => {
    const onJobs = scriptedBackend([callsTool('t1', 'add', { a: 2, b: 3 }), answers('queued')]);
    const jobsRun = await runMcpTools(makeBridge(onJobs).runTools, {
      client,
      server: 'jobs',
      prompt: 'Add 2 and 3',
    });

    expect(resultText(toolResults(jobsRun.messages)[0])).toBe('queued 2+3');
    expect(jobs.callLog).toEqual([{ name: 'add', args: { a: 2, b: 3 } }]);
    expect(calc.calls).toEqual([]);

    const onCalc = scriptedBackend([callsTool('t2', 'add', { a: 2, b: 3 }), answers('5')]);
    await runMcpTools(makeBridge(onCalc).runTools, {
      client,
      server: 'calc',
      prompt: 'Add 2 and 3',
    });

    expect(calc.calls).toEqual(['add']);
    expect(jobs.callLog).toHaveLength(1);
  });

  it('reports a tool error (isError: true) to the model and keeps going', async () => {
    const backend = scriptedBackend([callsTool('t1', 'wipe'), answers('I could not wipe it.')]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Wipe the disk',
    });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('I could not wipe it.');
    const [fedBack] = toolResults(backend.requests[1]?.messages ?? []);
    expect(fedBack?.isError).toBe(true);
    expect(resultText(fedBack)).toBe('wipe failed: disk is read-only');
  });

  it('does not offer, and will not run, a tool removed by toolFilter', async () => {
    const backend = scriptedBackend([callsTool('t1', 'wipe'), answers('ok')]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Wipe the disk',
      toolFilter: (tool) => tool.annotations?.destructiveHint !== true,
    });

    expect(offered(backend.requests[0])).toEqual(['add', 'echo', 'slow']);
    const [fedBack] = toolResults(result.messages);
    expect(fedBack?.isError).toBe(true);
    expect(resultText(fedBack)).toBe('Unknown tool: wipe');
    expect(calc.calls).toEqual([]);
  });

  it('cancels the in-flight MCP request when the signal aborts, and rejects the run', async () => {
    const controller = new AbortController();
    const backend = scriptedBackend([callsTool('t1', 'slow'), answers('never reached')]);

    const run = runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Wait',
      signal: controller.signal,
    });
    const settled = run.catch((error: unknown) => error);

    await calc.slowStarted;
    controller.abort(new Error('user cancelled'));

    expect(await settled).toMatchObject({ message: 'user cancelled' });
    // The server was told: the handler's own signal fired (notifications/cancelled)
    await calc.slowCancelled;
    expect(calc.calls).toEqual(['slow']);
  });

  it("returns status 'aborted' with onAbort: 'return'", async () => {
    const controller = new AbortController();
    const backend = scriptedBackend([callsTool('t1', 'slow'), answers('never reached')]);

    const run = runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Wait',
      signal: controller.signal,
      onAbort: 'return',
    });

    await calc.slowStarted;
    controller.abort();
    const result = await run;

    expect(result.status).toBe('aborted');
    expect(backend.requests).toHaveLength(1);
  });
});

// ============================================================================
// Tasks
// ============================================================================

describe('task-capable tools (preferTasks)', () => {
  it('awaits the task to its final result through callToolTask', async () => {
    const backend = scriptedBackend([
      callsTool('t1', 'report', { topic: 'whales' }),
      answers('Here is the report.'),
    ]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'jobs',
      prompt: 'Report on whales',
      preferTasks: true,
    });

    expect(result.text).toBe('Here is the report.');
    const [fedBack] = toolResults(backend.requests[1]?.messages ?? []);
    expect(fedBack?.isError).toBeFalsy();
    expect(resultText(fedBack)).toBe('report on whales');
    // Ran once: the task call is not preceded or followed by a plain call
    expect(jobs.callLog).toEqual([{ name: 'report', args: { topic: 'whales' } }]);
  });

  it('without preferTasks, a task handle is a typed tool error and never result text', async () => {
    // MCPClient.callTool hands the server's task handle back as
    // `{ taskId, status: 'working', content: [] }`.
    const definitions = await mcpToolsToDefinitions(client, { server: 'jobs' });
    const error = await definitions.report
      ?.execute({ topic: 'whales' }, { toolCallId: 'c1', messages: [] })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpTaskUnresolvedError);
    expect((error as McpTaskUnresolvedError).toolName).toBe('report');
    expect((error as McpTaskUnresolvedError).status).toBe('working');

    const backend = scriptedBackend([
      callsTool('t1', 'report', { topic: 'whales' }),
      answers('No report.'),
    ]);
    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'jobs',
      prompt: 'Report on whales',
    });

    const [fedBack] = toolResults(result.messages);
    expect(fedBack?.isError).toBe(true);
    expect(resultText(fedBack)).toMatch(/returned a task handle/);
  });

  it('cancels the task on the server when the signal aborts', async () => {
    jobs.spec.tools?.push({
      name: 'long_report',
      description: 'Takes a minute',
      inputSchema: NO_INPUT,
      task: true,
      taskDelayMs: 60_000,
      handler: () => ({ content: [{ type: 'text', text: 'late' }] }),
    });
    await jobs.notifyToolListChanged();
    await expect
      .poll(() => client.listTools('jobs').map((tool) => tool.name))
      .toContain('long_report');

    const taskIds: string[] = [];
    const callToolTask: MCPClient['callToolTask'] = async (name, args, opts) => {
      const handle = await client.callToolTask(name, args, opts);
      taskIds.push(handle.taskId);
      return handle as never;
    };
    const controller = new AbortController();
    const definitions = await mcpToolsToDefinitions(
      { listTools: (server) => client.listTools(server), callTool: client.callTool, callToolTask },
      { server: 'jobs', preferTasks: true, signal: controller.signal }
    );

    const pending = definitions.long_report
      ?.execute({}, { toolCallId: 'c1', messages: [] })
      .catch((e: unknown) => e);
    await expect.poll(() => taskIds).toHaveLength(1);
    controller.abort(new Error('stop'));

    expect(await pending).toMatchObject({ message: 'stop' });
    await expect
      .poll(async () => (await client.getTask(taskIds[0]!, 'jobs')).status)
      .toBe('cancelled');
  });

  it('on a server without the tasks extension, preferTasks is a tool error naming the extension', async () => {
    const backend = scriptedBackend([callsTool('t1', 'echo', { text: 'hi' }), answers('ok')]);

    const result = await runMcpTools(makeBridge(backend).runTools, {
      client,
      server: 'calc',
      prompt: 'Echo hi',
      preferTasks: true,
    });

    const [fedBack] = toolResults(result.messages);
    expect(fedBack?.isError).toBe(true);
    expect(resultText(fedBack)).toMatch(/does not advertise the tasks extension/);
    expect(calc.calls).toEqual([]);
  });
});
