/**
 * Tool names across servers: with no `server`, a name that two or more servers
 * offer is exposed as `<server>__<tool>` and called on its own server. Backed
 * by a fake McpClientLike (no real MCP server).
 */

import { describe, it, expect } from 'vitest';
import { mcpToolsToDefinitions, runMcpTools } from '@johnhenry/aimatey-mcp';
import type { McpClientLike, McpToolSchema } from '@johnhenry/aimatey-mcp';
import type { RunToolsOptions, RunToolsResult } from '@johnhenry/aimatey-types';

const SCHEMA = { type: 'object', properties: { a: { type: 'number' } } };
const CTX = { toolCallId: 'c1', messages: [] };

function tool(name: string, server?: string, extra: Partial<McpToolSchema> = {}): McpToolSchema {
  return { name, description: `${server ?? '-'}/${name}`, inputSchema: SCHEMA, server, ...extra };
}

interface Call {
  name: string;
  server?: string;
  task?: boolean;
}

function fakeClient(listing: McpToolSchema[]): {
  client: McpClientLike;
  calls: Call[];
  listed: Array<string | undefined>;
} {
  const calls: Call[] = [];
  const listed: Array<string | undefined> = [];
  const client: McpClientLike = {
    listTools: (server) => {
      listed.push(server);
      return server === undefined ? listing : listing.filter((t) => t.server === server);
    },
    callTool: async (name, _args, opts) => {
      calls.push({ name, server: opts?.server });
      return { content: [{ type: 'text', text: `${opts?.server ?? '?'}:${name}` }] };
    },
    callToolTask: async (name, _args, opts) => {
      calls.push({ name, server: opts?.server, task: true });
      return {
        result: async () => ({ content: [{ type: 'text', text: `task ${opts?.server}:${name}` }] }),
      };
    },
  };
  return { client, calls, listed };
}

const names = (defs: Record<string, unknown>): string[] => Object.keys(defs).sort();

describe('colliding tool names across servers', () => {
  it('qualifies only the colliding names and calls them on their own server', async () => {
    const { client, calls } = fakeClient([
      tool('add', 'calc'),
      tool('echo', 'calc'),
      tool('add', 'jobs'),
      tool('report', 'jobs'),
    ]);
    const defs = await mcpToolsToDefinitions(client);

    expect(names(defs)).toEqual(['calc__add', 'echo', 'jobs__add', 'report']);
    expect(defs.calc__add?.description).toBe('calc/add');
    expect(defs.jobs__add?.description).toBe('jobs/add');

    await expect(defs.jobs__add?.execute({}, CTX)).resolves.toBe('jobs:add');
    await expect(defs.calc__add?.execute({}, CTX)).resolves.toBe('calc:add');
    await defs.echo?.execute({}, CTX);
    // Qualified calls carry the server tag and the original name; unique ones are untouched
    expect(calls).toEqual([
      { name: 'add', server: 'jobs' },
      { name: 'add', server: 'calc' },
      { name: 'echo', server: undefined },
    ]);
  });

  it('keeps every name plain when none collides', async () => {
    const { client, calls } = fakeClient([tool('a', 'x'), tool('b', 'y')]);
    const defs = await mcpToolsToDefinitions(client);
    expect(names(defs)).toEqual(['a', 'b']);
    expect(defs.a?.metadata).toBeUndefined();
    await defs.a?.execute({}, CTX);
    expect(calls).toEqual([{ name: 'a', server: undefined }]);
  });

  it('does not rename anything when `server` is given', async () => {
    const { client, calls, listed } = fakeClient([tool('add', 'calc'), tool('add', 'jobs')]);
    const defs = await mcpToolsToDefinitions(client, { server: 'jobs' });
    expect(listed).toEqual(['jobs']);
    expect(names(defs)).toEqual(['add']);
    await defs.add?.execute({}, CTX);
    expect(calls).toEqual([{ name: 'add', server: 'jobs' }]);
  });

  it('does not qualify a same-named tool that has no server tag', async () => {
    const { client } = fakeClient([tool('add'), tool('add')]);
    expect(names(await mcpToolsToDefinitions(client))).toEqual(['add']);
  });

  it('records the original name and server under metadata.mcp, next to the rest', async () => {
    const { client } = fakeClient([
      tool('add', 'calc', { title: 'Add', annotations: { readOnlyHint: true } }),
      tool('add', 'jobs'),
    ]);
    const defs = await mcpToolsToDefinitions(client);
    expect(defs.calc__add?.metadata).toEqual({
      mcp: { title: 'Add', annotations: { readOnlyHint: true }, name: 'add', server: 'calc' },
    });
    expect(defs.jobs__add?.metadata).toEqual({ mcp: { name: 'add', server: 'jobs' } });
  });

  it('toolFilter sees the full schema under the original name, and names do not depend on it', async () => {
    const { client } = fakeClient([
      tool('add', 'calc', { annotations: { destructiveHint: true } }),
      tool('add', 'jobs'),
    ]);
    const seen: McpToolSchema[] = [];
    const defs = await mcpToolsToDefinitions(client, {
      toolFilter: (t) => {
        seen.push(t);
        return t.annotations?.destructiveHint !== true;
      },
    });

    expect(seen.map((t) => [t.name, t.server])).toEqual([
      ['add', 'calc'],
      ['add', 'jobs'],
    ]);
    expect(seen[0]?.annotations).toEqual({ destructiveHint: true });
    // calc's `add` is filtered out, yet jobs' stays qualified
    expect(names(defs)).toEqual(['jobs__add']);
  });

  it('a qualified name never displaces a real tool of the same name', async () => {
    const { client, calls } = fakeClient([
      tool('add', 'calc'),
      tool('add', 'jobs'),
      tool('calc__add', 'other'),
    ]);
    const defs = await mcpToolsToDefinitions(client);

    expect(names(defs)).toEqual(['calc__add', 'calc__add_2', 'jobs__add']);
    // The real tool keeps its name and its server; calc's `add` takes the suffix
    expect(defs.calc__add?.description).toBe('other/calc__add');
    expect(defs.calc__add_2?.description).toBe('calc/add');
    await defs.calc__add_2?.execute({}, CTX);
    await defs.calc__add?.execute({}, CTX);
    expect(calls).toEqual([
      { name: 'add', server: 'calc' },
      { name: 'calc__add', server: undefined },
    ]);
  });

  it('two different (server, tool) pairs that qualify to one name stay distinct', async () => {
    // "a__b" + "c" and "a" + "b__c" both become a__b__c
    const { client, calls } = fakeClient([
      tool('c', 'a__b'),
      tool('c', 'z'),
      tool('b__c', 'a'),
      tool('b__c', 'y'),
    ]);
    const defs = await mcpToolsToDefinitions(client);

    expect(names(defs)).toEqual(['a__b__c', 'a__b__c_2', 'y__b__c', 'z__c']);
    await defs.a__b__c?.execute({}, CTX);
    await defs.a__b__c_2?.execute({}, CTX);
    expect(calls).toEqual([
      { name: 'c', server: 'a__b' },
      { name: 'b__c', server: 'a' },
    ]);
  });

  it('exposes only provider-safe names, whatever the server is called', async () => {
    const { client, calls } = fakeClient([
      tool('go', 'my server.v2'),
      tool('go', 'ünï'),
      tool('go', 'x'.repeat(80)),
    ]);
    const defs = await mcpToolsToDefinitions(client);
    for (const name of Object.keys(defs)) {
      expect(name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }
    expect(Object.keys(defs)).toHaveLength(3);
    await defs.my_server_v2__go?.execute({}, CTX);
    expect(calls).toEqual([{ name: 'go', server: 'my server.v2' }]);
  });

  it('routes qualified calls through callToolTask when preferTasks is set', async () => {
    const { client, calls } = fakeClient([tool('add', 'calc'), tool('add', 'jobs')]);
    const defs = await mcpToolsToDefinitions(client, { preferTasks: true });
    await expect(defs.jobs__add?.execute({}, CTX)).resolves.toBe('task jobs:add');
    expect(calls).toEqual([{ name: 'add', server: 'jobs', task: true }]);
  });
});

describe('runMcpTools with colliding names', () => {
  it('hands the model the qualified names', async () => {
    const { client } = fakeClient([tool('add', 'calc'), tool('add', 'jobs'), tool('echo', 'calc')]);
    let offered: string[] = [];
    const result = await runMcpTools(
      async (options: RunToolsOptions) => {
        offered = Object.keys(options.tools);
        return { status: 'completed' } as unknown as RunToolsResult;
      },
      { client, prompt: 'hi' }
    );
    expect(result.status).toBe('completed');
    expect(offered.sort()).toEqual(['calc__add', 'echo', 'jobs__add']);
  });
});
