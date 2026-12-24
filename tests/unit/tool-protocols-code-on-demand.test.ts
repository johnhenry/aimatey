/**
 * `code` protocol, on-demand tool loading (#246): above `onDemandThreshold`
 * the prompt lists no tools and the snippet finds them with `tools.search` /
 * `tools.describe`. Uses a 200-tool fixture and an in-process fake executor.
 */

import { describe, it, expect } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  ToolDefinition,
} from '@johnhenry/aimatey-types';
import {
  codeProtocol,
  searchTools,
  buildOnDemandCodePrompt,
  type CodeExecutor,
  type CodeRunOptions,
} from '@johnhenry/aimatey-tool-protocols';

const SERVICES = [
  'billing', 'calendar', 'crm', 'dns', 'email', 'files', 'git', 'hr', 'inventory', 'jobs',
  'kv', 'logs', 'maps', 'notes', 'orders', 'payments', 'queue', 'reports', 'search_index', 'tickets',
]; // prettier-ignore
const ACTIONS = [
  ['list', 'List every'], ['get', 'Fetch one'], ['create', 'Create a new'], ['update', 'Change an existing'],
  ['delete', 'Remove one'], ['archive', 'Archive one'], ['restore', 'Restore an archived'],
  ['export', 'Export all'], ['count', 'Count the'], ['watch', 'Subscribe to changes of a'],
] as const; // prettier-ignore

/** 20 services x 10 actions = 200 tools, e.g. `billing_create`. */
function fixture(calls: string[] = []): Record<string, ToolDefinition> {
  const tools: Record<string, ToolDefinition> = {};
  for (const service of SERVICES) {
    for (const [action, text] of ACTIONS) {
      const name = `${service}_${action}`;
      tools[name] = {
        description: `${text} ${service.replace('_', ' ')} record`,
        parameters: {
          type: 'object',
          properties: { id: { type: 'string', description: `${service} id` } },
          required: ['id'],
        },
        execute: ({ id }: Record<string, unknown>) => {
          calls.push(`${name}:${String(id)}`);
          return { ok: true, name, id };
        },
      } as ToolDefinition;
    }
  }
  tools.billing_create.description = 'Create an invoice for a customer';
  return tools;
}

function backend(replies: string[]): BackendAdapter & { requests: IRChatRequest[] } {
  let call = 0;
  const requests: IRChatRequest[] = [];
  return {
    metadata: {
      name: 'fake',
      version: '1.0.0',
      provider: 'Mock',
      capabilities: {
        streaming: false,
        multiModal: false,
        tools: false,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
      },
    },
    requests,
    fromIR: (r) => r,
    toIR: () => {
      throw new Error('unused');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock interface
    execute: async (request: IRChatRequest): Promise<IRChatResponse> => {
      requests.push(request);
      const text = replies[Math.min(call++, replies.length - 1)];
      return {
        message: { role: 'assistant', content: text },
        finishReason: 'stop',
        metadata: request.metadata,
      } as IRChatResponse;
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock generator interface
    executeStream: async function* () {
      throw new Error('unused');
    },
  };
}

type Fn = (...a: unknown[]) => unknown;
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
  ...a: string[]
) => Fn;

function fakeExecutor(seen: CodeRunOptions[] = []): CodeExecutor {
  return {
    async run(code, opts) {
      seen.push(opts);
      const logs: string[] = [];
      const toolsObj: Record<string, (i: unknown) => Promise<unknown>> = {};
      for (const n of opts.toolNames) toolsObj[n] = (i) => opts.callTool(n, i);
      try {
        const fn = new AsyncFunction('tools', 'console', code);
        const result = await fn(toolsObj, {
          log: (...a: unknown[]) =>
            logs.push(a.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')),
        });
        return { logs, result };
      } catch (e) {
        const err = e as Error;
        return { logs, error: { name: err.name, message: err.message } };
      }
    },
  };
}

const bridgeOf = (b: BackendAdapter) => new Bridge(new OpenAIFrontendAdapter(), b);
const fence = (code: string) => '```js\n' + code + '\n```';
const system = (b: { requests: IRChatRequest[] }) => String(b.requests[0].messages[0].content);
const feedback = (b: { requests: IRChatRequest[] }, n: number) =>
  String(b.requests[n].messages.at(-1)?.content);

describe('code protocol on-demand tools (#246)', () => {
  it('without a threshold the prompt still lists all 200 tools', async () => {
    const b = backend(['done']);
    await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(),
      protocol: codeProtocol({ executor: fakeExecutor() }),
    });
    expect(system(b)).toContain('tickets_watch(input: {');
    expect(system(b)).not.toContain('search(query');
    expect(system(b).length).toBeGreaterThan(20000);
  });

  it('above the threshold the prompt lists no tool, only search and describe', async () => {
    const b = backend(['done']);
    await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(),
      protocol: codeProtocol({ executor: fakeExecutor(), onDemandThreshold: 50 }),
    });
    const prompt = system(b);
    expect(prompt).toContain('search(query: string | { query: string; limit?: number })');
    expect(prompt).toContain('describe(name: string)');
    expect(prompt).toContain('There are 200 tools');
    for (const name of Object.keys(fixture())) {
      expect(prompt).not.toContain(name);
    }
    expect(prompt.length).toBeLessThan(4000);
    expect(prompt).toBe(buildOnDemandCodePrompt(fixture()));
  });

  it('at or below the threshold nothing changes', async () => {
    const seen: CodeRunOptions[] = [];
    const b = backend([fence('return 1'), 'done']);
    await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(),
      protocol: codeProtocol({ executor: fakeExecutor(seen), onDemandThreshold: 200 }),
    });
    expect(system(b)).toContain('tickets_watch(input: {');
    expect(seen[0].toolNames).toHaveLength(200);
    expect(seen[0].toolNames).not.toContain('search');
  });

  it('a snippet searches, then calls the tool it found through the normal path', async () => {
    const calls: string[] = [];
    const gated: string[] = [];
    const seen: CodeRunOptions[] = [];
    const b = backend([
      fence("console.log(await tools.search('create invoice'))"),
      fence("console.log(await tools.billing_create({ id: 'C-1' }))"),
      'Invoice created.',
    ]);
    const r = await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(calls),
      protocol: codeProtocol({ executor: fakeExecutor(seen), onDemandThreshold: 50 }),
      gate: (call) => {
        gated.push(call.name);
        return { action: 'allow' };
      },
    });
    expect(seen[0].toolNames).toHaveLength(202);
    expect(seen[0].toolNames.slice(-2)).toEqual(['search', 'describe']);

    const hits = JSON.parse(feedback(b, 1).replace(/^Output:\n/, '')) as {
      name: string;
      description: string;
      signature: string;
    }[];
    expect(hits[0].name).toBe('billing_create');
    expect(hits[0].description).toBe('Create an invoice for a customer');
    expect(hits[0].signature).toContain('billing_create(input: {');
    expect(hits[0].signature).toContain('id: string;');
    expect(hits.length).toBeLessThanOrEqual(8);

    // The lookup is not a tool call: no gate, no step entry. The real call is both.
    expect(r.steps[0].toolCalls).toEqual([]);
    expect(r.steps[1].toolCalls.map((c) => c.name)).toEqual(['billing_create']);
    expect(gated).toEqual(['billing_create']);
    expect(calls).toEqual(['billing_create:C-1']);
    expect(r.text).toBe('Invoice created.');
  });

  it('describe returns one signature and rejects an unknown name', async () => {
    const b = backend([
      fence(
        "console.log(await tools.describe('dns_update'));\n" +
          "console.log(await tools.describe({ name: 'dns_get' }));\n" +
          "await tools.describe('nope')"
      ),
      'done',
    ]);
    await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(),
      protocol: codeProtocol({ executor: fakeExecutor(), onDemandThreshold: 50 }),
    });
    const fb = feedback(b, 1);
    expect(fb).toContain('"name":"dns_update"');
    expect(fb).toContain('"name":"dns_get"');
    expect(fb).toContain('Unknown tool: nope');
    expect(fb).toContain('tools.search(query)');
  });

  it('an argument that is still invalid is rejected by validation as before', async () => {
    const b = backend([fence('await tools.billing_create({})'), 'done']);
    const r = await bridgeOf(b).runTools({
      prompt: 'p',
      tools: fixture(),
      protocol: codeProtocol({ executor: fakeExecutor(), onDemandThreshold: 50 }),
    });
    expect(r.steps[0].toolResults[0].isError).toBe(true);
    expect(feedback(b, 1)).toContain('Error');
  });

  it('a tool of your own named search keeps its name: on-demand mode is not entered', async () => {
    const tools = fixture();
    tools.search = {
      description: 'Full-text search',
      parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
      execute: () => 'mine',
    } as ToolDefinition;
    const seen: CodeRunOptions[] = [];
    const b = backend([fence("return await tools.search({ q: 'x' })"), 'done']);
    const r = await bridgeOf(b).runTools({
      prompt: 'p',
      tools,
      protocol: codeProtocol({ executor: fakeExecutor(seen), onDemandThreshold: 50 }),
    });
    expect(system(b)).toContain('tickets_watch(input: {');
    expect(seen[0].toolNames).toHaveLength(201);
    expect(r.steps[0].toolCalls.map((c) => c.name)).toEqual(['search']);
    expect(feedback(b, 1)).toContain('mine');
  });
});

describe('on-demand mode with tool names that are not identifiers (#246)', () => {
  const RULE = 'await tools["mail.send-now"]({...})';

  it('adds the bracket rule only when a name needs it', () => {
    const plain = fixture();
    expect(buildOnDemandCodePrompt(plain)).not.toContain(RULE);

    const dotted = { ...plain, 'github.list-issues': plain.git_list };
    const prompt = buildOnDemandCodePrompt(dotted);
    expect(prompt).toContain(RULE);
    // One line, and still no tool of the caller's in the prompt.
    expect(prompt).not.toContain('github.list-issues');
    expect(
      prompt
        .split('\n')
        .filter((line) => !line.includes(RULE))
        .join('\n')
    ).toBe(buildOnDemandCodePrompt(plain).replace('200 tools', '201 tools'));
  });

  it('a snippet finds such a tool and calls it with brackets, through the gate', async () => {
    const calls: string[] = [];
    const gated: string[] = [];
    const tools = fixture(calls);
    tools['github.list-issues'] = {
      description: 'Open issues of a repository',
      parameters: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] },
      execute: ({ repo }: Record<string, unknown>) => {
        calls.push(`github:${String(repo)}`);
        return [];
      },
    } as ToolDefinition;
    const b = backend([
      fence("console.log(await tools.search('open issues repository'))"),
      fence('console.log(await tools["github.list-issues"]({ repo: \'a/b\' }))'),
      'None open.',
    ]);
    const r = await bridgeOf(b).runTools({
      prompt: 'p',
      tools,
      protocol: codeProtocol({ executor: fakeExecutor(), onDemandThreshold: 50 }),
      gate: (call) => {
        gated.push(call.name);
        return { action: 'allow' };
      },
    });
    expect(system(b)).toContain(RULE);
    const hits = JSON.parse(feedback(b, 1).replace(/^Output:\n/, '')) as { signature: string }[];
    expect(hits[0].signature).toMatch(/"github\.list-issues"\(input: \{/);
    expect(gated).toEqual(['github.list-issues']);
    expect(calls).toEqual(['github:a/b']);
    expect(r.steps[1].toolResults[0].isError).toBeFalsy();
  });
});

describe('searchTools', () => {
  const tools = fixture();

  it('ranks a name match above a description match and honours limit', () => {
    expect(searchTools(tools, 'invoice')[0].name).toBe('billing_create');
    expect(searchTools(tools, 'tickets delete')[0].name).toBe('tickets_delete');
    expect(searchTools(tools, 'archive')).toHaveLength(8);
    expect(searchTools(tools, 'archive', 3)).toHaveLength(3);
    // 20 names contain "archive" and 20 more descriptions say "archived": capped at 25,
    // every name match before any description match.
    const all = searchTools(tools, 'archive', 500);
    expect(all).toHaveLength(25);
    expect(all.slice(0, 20).every((h) => h.name.endsWith('_archive'))).toBe(true);
    expect(all.slice(20).every((h) => h.name.endsWith('_restore'))).toBe(true);
  });

  it('puts an exact name first, matches plurals by prefix, and returns nothing for noise', () => {
    expect(searchTools(tools, 'kv_get')[0].name).toBe('kv_get');
    expect(searchTools(tools, 'invoices')[0].name).toBe('billing_create');
    expect(searchTools(tools, '')).toEqual([]);
    expect(searchTools(tools, '???')).toEqual([]);
    expect(searchTools(tools, 'zeppelin')).toEqual([]);
  });
});
