/**
 * runTools loop hygiene (#272): `stopWhen`, a result instead of a throw at
 * the iteration limit, injectable clock and id source, the abort signal
 * reaching the gate, and one `status` covering every way a run ends.
 */

import { describe, it, expect } from 'vitest';
import { Bridge, createDecisionGate } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createMockDecisionBackend } from '@johnhenry/aimatey-testing';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRDecisionRequest,
  IRDecisionResponse,
  RunToolsState,
  ToolCallGateCall,
  ToolDefinition,
} from '@johnhenry/aimatey-types';

type Scripted = Partial<IRChatResponse>;

function scriptedBackend(
  script: Scripted[],
  onExecute?: (request: IRChatRequest, call: number, signal?: AbortSignal) => void
): BackendAdapter & { requests: IRChatRequest[] } {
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
      onExecute?.(request, call, signal);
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

const callsTool = (id: string, name = 'get_weather'): Scripted => ({
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use' as const, id, name, input: { city: 'SF' } }],
  },
  finishReason: 'tool_calls',
});

const weather: ToolDefinition = {
  description: 'Get weather',
  parameters: {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
  },
  execute: () => 'sunny',
};
const tools = { get_weather: weather };

const makeBridge = (backend: BackendAdapter) => new Bridge(new OpenAIFrontendAdapter(), backend);

// ============================================================================
// stopWhen
// ============================================================================

describe('runTools stopWhen', () => {
  it('stops cleanly with status stop-when and everything accumulated', async () => {
    const backend = scriptedBackend([callsTool('t1'), callsTool('t2'), callsTool('t3')]);

    const result = await makeBridge(backend).runTools({
      prompt: 'Go',
      tools,
      stopWhen: (state) => state.iteration >= 2,
    });

    expect(result.status).toBe('stop-when');
    expect(result.text).toBe('');
    expect(backend.requests).toHaveLength(2);
    expect(result.steps).toHaveLength(2);
    // user, (assistant, tool) x 2
    expect(result.messages).toHaveLength(5);
    expect(result.messages[4]?.role).toBe('tool');
    expect(result.response).toBe(result.steps[1]?.response);
    expect(result.totalUsage.totalTokens).toBe(30);
  });

  it('passes the run state: iteration, step, steps, messages, tool calls, usage, denials', async () => {
    const backend = scriptedBackend([callsTool('t1'), callsTool('t2'), {}]);
    const seen: RunToolsState[] = [];

    const result = await makeBridge(backend).runTools({
      prompt: 'Go',
      tools,
      gate: (call) =>
        call.toolCallId === 't2' ? { action: 'deny', reason: 'no' } : { action: 'allow' },
      stopWhen: (state) => {
        // Snapshot: steps/toolCalls/denials are live arrays
        seen.push({
          ...state,
          steps: [...state.steps],
          toolCalls: [...state.toolCalls],
          denials: [...state.denials],
        });
        return false;
      },
    });

    // Not evaluated after the final answer
    expect(result.status).toBe('completed');
    expect(seen).toHaveLength(2);

    expect(seen[0]).toMatchObject({ iteration: 1, totalUsage: { totalTokens: 15 } });
    expect(seen[0]?.step).toBe(result.steps[0]);
    expect(seen[0]?.steps).toHaveLength(1);
    expect(seen[0]?.messages).toHaveLength(3);
    expect(seen[0]?.toolCalls).toEqual([
      { id: 't1', name: 'get_weather', input: { city: 'SF' }, iteration: 1 },
    ]);
    expect(seen[0]?.denials).toHaveLength(0);

    expect(seen[1]).toMatchObject({ iteration: 2, totalUsage: { totalTokens: 30 } });
    expect(seen[1]?.steps).toHaveLength(2);
    expect(seen[1]?.messages).toHaveLength(5);
    expect(seen[1]?.toolCalls.map((call) => [call.id, call.iteration])).toEqual([
      ['t1', 1],
      ['t2', 2],
    ]);
    expect(seen[1]?.denials).toHaveLength(1);
  });

  it('accepts an array (first true one stops) and async conditions', async () => {
    const backend = scriptedBackend([callsTool('t1')]);
    const checked: string[] = [];

    const result = await makeBridge(backend).runTools({
      prompt: 'Go',
      tools,
      stopWhen: [
        () => {
          checked.push('a');
          return false;
        },
        (state) => {
          checked.push('b');
          return Promise.resolve(state.toolCalls.length >= 3);
        },
        () => {
          checked.push('c');
          return false;
        },
      ],
    });

    expect(result.status).toBe('stop-when');
    expect(result.steps).toHaveLength(3);
    // c is skipped on the iteration where b stops the run
    expect(checked).toEqual(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b']);
  });

  it('runs after onStepFinish and rejects the run when a condition throws', async () => {
    const order: string[] = [];
    const run = makeBridge(scriptedBackend([callsTool('t1')])).runTools({
      prompt: 'Go',
      tools,
      onStepFinish: () => {
        order.push('step');
      },
      stopWhen: () => {
        order.push('stopWhen');
        throw new Error('bad condition');
      },
    });

    await expect(run).rejects.toThrow('bad condition');
    expect(order).toEqual(['step', 'stopWhen']);
  });
});

// ============================================================================
// Iteration limit
// ============================================================================

describe('runTools at the iteration limit', () => {
  it("returns status max-iterations with what was accumulated with onMaxIterations: 'return'", async () => {
    const backend = scriptedBackend([callsTool('t1')]);

    const result = await makeBridge(backend).runTools({
      prompt: 'Loop forever',
      maxIterations: 3,
      onMaxIterations: 'return',
      tools,
    });

    expect(result.status).toBe('max-iterations');
    expect(result.text).toBe('');
    expect(backend.requests).toHaveLength(3);
    expect(result.steps).toHaveLength(3);
    expect(result.messages).toHaveLength(7);
    expect(result.finishReason).toBe('tool_calls');
    expect(result.totalUsage).toEqual({ promptTokens: 30, completionTokens: 15, totalTokens: 45 });
    expect(result.denials).toEqual([]);
  });

  it('throws MAX_TOOL_ITERATIONS_EXCEEDED by default and when asked to', async () => {
    for (const onMaxIterations of [undefined, 'throw'] as const) {
      const run = makeBridge(scriptedBackend([callsTool('t1')])).runTools({
        prompt: 'Loop forever',
        maxIterations: 2,
        ...(onMaxIterations && { onMaxIterations }),
        tools,
      });

      await expect(run).rejects.toMatchObject({
        code: 'MAX_TOOL_ITERATIONS_EXCEEDED',
        details: { maxIterations: 2, steps: 2 },
      });
    }
  });

  it('still throws when no model call was made (nothing to return)', async () => {
    const backend = scriptedBackend([callsTool('t1')]);
    const run = makeBridge(backend).runTools({
      prompt: 'Go',
      maxIterations: 0,
      onMaxIterations: 'return',
      tools,
    });

    await expect(run).rejects.toMatchObject({ code: 'MAX_TOOL_ITERATIONS_EXCEEDED' });
    expect(backend.requests).toHaveLength(0);
  });

  it('a stopWhen that fires on the last allowed iteration wins over max-iterations', async () => {
    const result = await makeBridge(scriptedBackend([callsTool('t1')])).runTools({
      prompt: 'Go',
      maxIterations: 2,
      onMaxIterations: 'return',
      tools,
      stopWhen: (state) => state.iteration === 2,
    });
    expect(result.status).toBe('stop-when');
  });
});

// ============================================================================
// Injectable clock and id source
// ============================================================================

describe('runTools clock and id source', () => {
  it('uses the injected clock and id source for every request the loop builds', async () => {
    const run = async () => {
      const backend = scriptedBackend([callsTool('t1'), callsTool('t2'), {}]);
      let id = 0;
      let now = 1_000;
      const result = await makeBridge(backend).runTools({
        prompt: 'Go',
        tools,
        generateId: () => `req-${++id}`,
        clock: () => (now += 5),
      });
      return { backend, result };
    };

    const first = await run();
    expect(first.backend.requests.map((request) => request.metadata.requestId)).toEqual([
      'req-1',
      'req-2',
      'req-3',
    ]);
    expect(first.backend.requests.map((request) => request.metadata.timestamp)).toEqual([
      1_005, 1_010, 1_015,
    ]);

    // Same inputs, same run: nothing else in the loop reads a clock or random source
    const second = await run();
    expect(second.backend.requests.map((request) => request.metadata)).toEqual(
      first.backend.requests.map((request) => request.metadata)
    );
    expect(second.result.messages).toEqual(first.result.messages);
  });

  it('accepts a clock that returns 0', async () => {
    const backend = scriptedBackend([{}]);
    await makeBridge(backend).runTools({ prompt: 'Go', tools, clock: () => 0 });
    expect(backend.requests.map((request) => request.metadata.timestamp)).toEqual([0]);
  });

  it('defaults to a UUID and the wall clock', async () => {
    const backend = scriptedBackend([{}]);
    const before = Date.now();
    await makeBridge(backend).runTools({ prompt: 'Go', tools });

    const metadata = backend.requests[0]!.metadata;
    expect(metadata.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(metadata.timestamp).toBeGreaterThanOrEqual(before);
    expect(metadata.timestamp).toBeLessThanOrEqual(Date.now());
  });
});

// ============================================================================
// Abort signal and the gate
// ============================================================================

describe('runTools abort signal and the gate', () => {
  it('hands the run signal to the gate and to onReview', async () => {
    const controller = new AbortController();
    const gateCalls: ToolCallGateCall[] = [];
    let reviewSignal: AbortSignal | undefined;

    await makeBridge(scriptedBackend([callsTool('t1'), {}])).runTools({
      prompt: 'Go',
      tools,
      signal: controller.signal,
      gate: (call) => {
        gateCalls.push(call);
        return { action: 'review' };
      },
      onReview: (event) => {
        reviewSignal = event.signal;
      },
    });

    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0]?.signal).toBe(controller.signal);
    expect(reviewSignal).toBe(controller.signal);
  });

  it('leaves signal off the gate call when the run has none', async () => {
    const gateCalls: ToolCallGateCall[] = [];
    await makeBridge(scriptedBackend([callsTool('t1'), {}])).runTools({
      prompt: 'Go',
      tools,
      gate: (call) => {
        gateCalls.push(call);
        return { action: 'allow' };
      },
    });
    expect(gateCalls[0]).not.toHaveProperty('signal');
  });

  it('createDecisionGate forwards the signal to the decision call', async () => {
    const inner = createMockDecisionBackend({ answers: { safe: { type: 'noul', value: 0.9 } } });
    const signals: (AbortSignal | undefined)[] = [];
    const decider: BackendAdapter = {
      ...inner,
      decide: (request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> => {
        signals.push(signal);
        return inner.decide(request, signal);
      },
    };
    const controller = new AbortController();
    const gate = createDecisionGate(decider);

    // Directly
    await gate({
      name: 'get_weather',
      input: { city: 'SF' },
      iteration: 1,
      toolCallId: 't1',
      history: [{ role: 'user', content: 'Weather?' }],
      signal: controller.signal,
    });
    // Through the loop
    await makeBridge(scriptedBackend([callsTool('t1'), {}])).runTools({
      prompt: 'Weather?',
      tools,
      signal: controller.signal,
      gate,
    });

    expect(signals).toEqual([controller.signal, controller.signal]);
  });

  it('aborting during a decision rejects the run instead of denying the call', async () => {
    const controller = new AbortController();
    let executed = false;
    const decider = {
      ...createMockDecisionBackend({ answers: { safe: { type: 'noul', value: 0.9 } } }),
      decide: (_request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason as Error));
          controller.abort(new Error('user cancelled'));
        }),
    } as BackendAdapter;

    const run = makeBridge(scriptedBackend([callsTool('t1'), {}])).runTools({
      prompt: 'Go',
      tools: {
        get_weather: {
          ...weather,
          execute: () => {
            executed = true;
            return 'sunny';
          },
        },
      },
      signal: controller.signal,
      gate: createDecisionGate(decider),
    });

    await expect(run).rejects.toThrow('user cancelled');
    expect(executed).toBe(false);
  });
});

// ============================================================================
// Abort as a status
// ============================================================================

describe('runTools onAbort', () => {
  const abortOnSecondCall = (controller: AbortController) =>
    scriptedBackend([callsTool('t1'), callsTool('t2')], (_request, call) => {
      if (call === 2) {
        controller.abort(new Error('user cancelled'));
      }
    });

  it('rejects with the abort error by default', async () => {
    const controller = new AbortController();
    const run = makeBridge(abortOnSecondCall(controller)).runTools({
      prompt: 'Go',
      tools,
      signal: controller.signal,
    });
    await expect(run).rejects.toThrow('user cancelled');
  });

  it("returns status aborted with the completed iterations with onAbort: 'return'", async () => {
    const controller = new AbortController();
    const result = await makeBridge(abortOnSecondCall(controller)).runTools({
      prompt: 'Go',
      tools,
      signal: controller.signal,
      onAbort: 'return',
    });

    expect(result.status).toBe('aborted');
    expect(result.text).toBe('');
    expect(result.steps).toHaveLength(1);
    expect(result.messages).toHaveLength(3);
    expect(result.response).toBe(result.steps[0]?.response);
  });

  it('returns before asking the model again when the signal aborted between iterations', async () => {
    const controller = new AbortController();
    const backend = scriptedBackend([callsTool('t1')]);
    const result = await makeBridge(backend).runTools({
      prompt: 'Go',
      tools,
      signal: controller.signal,
      onAbort: 'return',
      onStepFinish: () => controller.abort(),
    });

    expect(result.status).toBe('aborted');
    expect(backend.requests).toHaveLength(1);
  });

  it('still rejects when the abort lands before the first iteration completes', async () => {
    const controller = new AbortController();
    controller.abort(new Error('too early'));
    const run = makeBridge(scriptedBackend([callsTool('t1')])).runTools({
      prompt: 'Go',
      tools,
      signal: controller.signal,
      onAbort: 'return',
    });
    await expect(run).rejects.toThrow();
  });

  it('reports aborted, not max-iterations, when the abort lands during the last allowed iteration', async () => {
    const controller = new AbortController();
    const abortingTool: ToolDefinition = {
      ...weather,
      execute: () => {
        controller.abort(new Error('user cancelled'));
        return 'sunny';
      },
    };
    const result = await makeBridge(scriptedBackend([callsTool('t1')])).runTools({
      prompt: 'Go',
      tools: { get_weather: abortingTool },
      maxIterations: 1,
      signal: controller.signal,
      onAbort: 'return',
    });

    expect(result.status).toBe('aborted');
    expect(result.steps).toHaveLength(1);
  });

  it('does not turn an unrelated error into an aborted result', async () => {
    const backend = scriptedBackend([callsTool('t1')], (_request, call) => {
      if (call === 2) {
        throw new Error('provider down');
      }
    });
    const run = makeBridge(backend).runTools({
      prompt: 'Go',
      tools,
      signal: new AbortController().signal,
      onAbort: 'return',
    });
    await expect(run).rejects.toThrow('provider down');
  });
});
