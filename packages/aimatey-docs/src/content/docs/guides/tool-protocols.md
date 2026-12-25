---
title: "Tool Protocols Guide"
description: "How bridge.runTools asks a model to act: native tool calling, a text protocol for models without tool support, and sandboxed JavaScript actions (code mode) with the gate on every call."
---

`bridge.runTools()` runs an agent loop: ask the model, run the tools it picks, feed results back, repeat. The **protocol** decides how the model is asked to act and how its reply is read. Everything else is shared by every protocol: the unknown-tool check, argument validation, the `gate`, `maxIterations`, `stopWhen`, `parallelToolCalls`, `maxDenials` and step reporting.

| Protocol | How the model acts | Use it when |
|---|---|---|
| `native` (default) | Provider tool calling (`tool_use` blocks) | The model supports tools. |
| `text` | One fenced JSON action in plain text | The model has no native tool support. |
| `code` | One JavaScript snippet against a `tools.*` API, run in a sandbox | You want chained or looping tool use in one model turn, and can run a sandbox. |
| `auto` | `native` if the backend reports `capabilities.tools`, else `text` | You do not know which models you will get. |

```ts
import { textProtocol, autoProtocol, codeProtocol, andboxExecutor } from '@johnhenry/aimatey-tool-protocols';

await bridge.runTools({ prompt, tools });                              // native
await bridge.runTools({ prompt, tools, protocol: autoProtocol() });    // native or text
await bridge.runTools({ prompt, tools, protocol: textProtocol() });
await bridge.runTools({
  prompt,
  tools,
  protocol: codeProtocol({ executor: andboxExecutor() }),
});
```

`auto` never picks `code`: that needs an executor and a sandbox decision.

## Text protocol

Tools are described in a system message (name, description, JSON schema). The model answers with one fenced `json` block, `{"tool": "name", "args": {...}}` (an array when `parallelToolCalls` is on), or with plain text for its final answer. Malformed attempts are fed back to the model as an error and cost an iteration. Expect more format mistakes from small models than from native tool calling.

## Code protocol

The model writes one JavaScript snippet instead of emitting tool calls:

```js
const cities = ['SF', 'NYC', 'Boston'];
const temps = await Promise.all(cities.map((city) => tools.get_temperature({ city })));
console.log(temps);
```

The snippet runs in a fresh sandbox. Only `console.log` output and the returned value go back to the model, so intermediate results stay out of its context. `final(answer)` ends the loop.

**Every `tools.x(...)` call goes through the same validation and gate as a native call.** A denied or invalid call throws inside the snippet (catchable with `try/catch`) and counts toward `maxDenials`. A decision-model gate (`createDecisionGate`) can approve, deny or send each call inside a snippet to review.

### What the sandbox gives you

`andboxExecutor()` uses [`@johnhenry/andbox`](https://github.com/johnhenry/andbox) `mode: 'wasm'`: the snippet runs in QuickJS-ng compiled to WebAssembly. It has no `fetch`, `WebSocket`, timers or `process`; its only way out is the host callback that dispatches to your tools. Fuel, memory, stack and wall-clock limits are enforced (defaults: fuel 20k, 32 MiB, 10 s, 50 tool calls per snippet), and none of them can be caught by the snippet. See andbox's threat model for what wasm mode does and does not protect against; it is not a replacement for OS-level isolation if you run hostile code.

Things to know:

- Tool arguments and results cross the boundary as JSON. `Map`, `Set`, `Date` and typed arrays do not survive.
- Each snippet starts from a fresh scope. State between steps goes through return values and `console.log`.
- Creating and disposing a sandbox costs roughly 100 ms per snippet (measured on this machine; tool calls add almost nothing).
- If a snippet calls `final()`, the calls made before it are listed in the last step's `RunToolsStep.toolCalls` / `toolResults`, like any other step.
- andbox is an **optional peer dependency**. Install it plus the pinned engine (`quickjs-emscripten-core`, `@jitl/quickjs-ng-wasmfile-release-sync`). In a browser, serve the engine module and `.wasm` yourself (see andbox's README).
- Bring your own sandbox by implementing `CodeExecutor` (`run(code, { callTool, toolNames, limits, signal })`).

## Telling tool text from the user's words

The `text` and `code` protocols send results back in a message with `role: 'user'`, because the model may have no tool role. Those messages carry `trust: 'tool'` on the IR message, so middleware and your own code can tell them from what the user wrote:

```ts
const toolText = result.messages.filter((m) => m.role === 'tool' || m.trust === 'tool');
```

`trust` is `'user'`, `'tool'` or `'third-party'` (set the others yourself where you know the source). It is a label only: no adapter sends it, the model does not see it, and it does not stop a prompt injection. A message without it has an unstated source, not a trusted one.

## How a run ends

Whatever the protocol, `result.status` says how the loop ended: `'completed'` (final answer), `'stop-when'` (a `stopWhen` condition returned true), `'max-denials'`, `'max-iterations'` (with `onMaxIterations: 'return'`; the default still throws `MAX_TOOL_ITERATIONS_EXCEEDED`) or `'aborted'` (with `onAbort: 'return'`; the default still rejects with the abort error). `text` is empty unless the status is `'completed'`; `messages`, `steps`, `totalUsage` and `denials` hold what was accumulated.

```ts
const result = await bridge.runTools({
  prompt,
  tools,
  protocol: 'text',
  onMaxIterations: 'return',
  stopWhen: ({ toolCalls, totalUsage }) => toolCalls.length >= 20 || totalUsage.totalTokens > 50_000,
});
```

`stopWhen` takes one condition or an array, sync or async. Each receives `{ iteration, step, steps, messages, toolCalls, totalUsage, denials }` after every iteration that ran tools. For reproducible runs, `generateId` and `clock` replace `crypto.randomUUID()` and `Date.now()` for the request metadata the loop stamps.

A custom `ToolProtocol` that runs tools while producing the final answer can return them on the `final` outcome (`{ kind: 'final', text, calls, results }`) so they appear in the last step.

## MCP tools

`@johnhenry/aimatey-mcp` tools work with every protocol, since they are ordinary `ToolDefinition`s:

```ts
const result = await runMcpTools(bridge.runTools, {
  client: mcpClient,
  prompt: 'Which of my repos has the most open issues?',
  protocol: codeProtocol({ executor: andboxExecutor() }),
});
```

When an MCP tool declares an `outputSchema`, it is carried onto the definition (`ToolDefinition.outputSchema`), the tool returns its `structuredContent` as a value, and the `code` protocol's prompt types the result (`Promise<{ name: string; ... }>`). Tools without one are typed `Promise<unknown>`.

The whole tool interface is placed in the prompt. For servers with very large tool sets, filter with `toolFilter` for now.

## Choosing

Use `native` for models that support it, and `auto` when the model set varies (it falls back to `text`). `code` keeps large tool results out of the model's context and can chain calls in one turn. In the [benchmark](./tool-protocol-benchmark) (five tasks, 10 runs per cell) it clearly beat `native` on three tasks with two 3B local models: chained calls, a fan-out with a sum, and an aggregate over a large result. With `gpt-5.4-mini` it had the same success as `native` and used more tokens on the tasks both solved. Try it on your own model and tasks before relying on it, and only if you can accept the sandbox dependency.
