# @johnhenry/aimatey-tool-protocols

Tool-calling protocols for `bridge.runTools()`: `text` (models without native tool support) and `code` (sandboxed JavaScript actions). Work in progress; see johnhenry/aimatey#237.

## text and auto

`text` lets models with no native tool support use `bridge.runTools()`. Tools are described (name, description, JSON schema) in a system message; the model replies with one fenced JSON block to call a tool, or plain text to answer.

````ts
import { textProtocol, autoProtocol } from '@johnhenry/aimatey-tool-protocols';

await bridge.runTools({ prompt, tools, protocol: textProtocol() });
````

The model is asked to reply with:

````
```json
{"tool": "get_weather", "args": {"city": "Paris"}}
```
````

(an array of such objects when `parallelToolCalls` is on). Parsing is tolerant: prose around the block, a missing fence and trailing commas are accepted. A reply that clearly tried to call a tool but cannot be read (invalid JSON, no `tool` key) is sent back to the model as an error and uses up an iteration. Unknown tools and invalid arguments come back as error results. Every call goes through the same validation, `gate` and `execute` path as native calls. Results return as a user message: `Tool result for add (text-1-0): 5`.

`autoProtocol()` uses native tool calling when the backend advertises it and `text` otherwise; an unknown capability counts as native.

To select by name (`protocol: 'text'` or `'auto'`), register them once:

```ts
import { registerTextProtocols } from '@johnhenry/aimatey-tool-protocols';
registerTextProtocols();
```

`runMcpTools` accepts `protocol` too, so MCP tools work on any model.

## `code` protocol: sandboxed JavaScript actions

The model writes one JavaScript snippet instead of emitting tool calls. The snippet calls your tools as `await tools.name({...})`, prints with `console.log`, and finishes with `return` or `final(answer)`. A reply with no code block is the final answer.

```ts
import { codeProtocol, andboxExecutor } from '@johnhenry/aimatey-tool-protocols';

const result = await bridge.runTools({
  prompt: 'Which of these cities is warmest?',
  tools, // the same ToolDefinition record you use with native calling
  protocol: codeProtocol({
    executor: andboxExecutor(),
    limits: { fuel: 20_000, memoryBytes: 32 * 1024 * 1024, deadlineMs: 10_000, maxToolCalls: 50 },
    maxLogChars: 4000,
  }),
  gate, // sees every call the snippet makes
});
```

`registerCodeProtocol(executor)` registers it so `protocol: 'code'` works. Install the optional peer and its pinned engine (andbox is never a dependency of this package):

```sh
npm install @johnhenry/andbox
npm install --save-exact quickjs-emscripten-core@0.32.0 @jitl/quickjs-ng-wasmfile-release-sync@0.32.0
```

Without them `andboxExecutor()` fails on first use with andbox's `ERR_ANDBOX_ENGINE_MISSING` / an install message. Bring your own sandbox by implementing `CodeExecutor` (`run(code, { callTool, toolNames, limits, signal }) => { logs, result, final, error, fuelUsed }`); the interface has no sandbox dependency. `fuelUsed` is optional: how much of `limits.fuel` the snippet used, in the executor's own unit. `andboxExecutor` reports andbox's count (about one per 10,000 VM operations), also for a snippet that failed, and leaves it out when the sandbox was stopped before it could report.

### What the loop guarantees

- Every `tools.name(...)` call goes through `ctx.invoke`: unknown-tool check, argument validation, your `gate`, then `execute`. Denials and validation errors throw inside the snippet (catchable with `try/catch`), and denials count toward `maxDenials`.
- Calls made by a snippet appear in `RunToolsStep.toolCalls` with ids `code-<iteration>-<n>`. That includes a snippet that ends in `final(answer)`: its calls and results are in the last step.
- Snippet errors (syntax, thrown, fuel, memory, deadline) go back to the model as a readable message and use up an iteration. Output is truncated to `maxLogChars`; a notice after the cut says that the output is incomplete and tells the model to filter or compute in code, or to print a long text in parts. The notice (about 400 characters) is not counted in the limit.
- A fresh sandbox per snippet: nothing persists between steps.
- `retryHint: true` (off by default, experimental) ends the feedback message with one line asking for a corrected call in a new code block whenever a tool call in the snippet failed. It is for models that answer a tool error by asking the user. Measured on `qwen2.5:3b` it led to a corrected call in 10 of 10 runs, but to no more right answers and about 5 times the tokens, so it is off by default (#252). Pass a string to use your own line.
- `silentHint: true` (off by default, experimental) is for a snippet that called tools but neither printed nor returned anything. The feedback then names the calls that gave a result and asks for `console.log` or `return`, instead of saying only that there was no output (#252). Measured on `qwen2.5:3b` together with `retryHint` it gave 2 right answers in 10 runs instead of 1, which is within chance, at about 24% more tokens. It does not come when no call gave a result. The model runs the calls again, so leave it off for tools that must not run twice, or check them in your `gate`.

### Large tool sets: `onDemandThreshold` (experimental)

By default every tool is written into the system prompt as a typed `declare const tools` block, which gets long with hundreds of tools (an MCP server, for example). Pass `onDemandThreshold: n` to `codeProtocol` and, when `runTools` gets more than `n` tools, the prompt lists none of them. The snippet gets two extra functions instead:

- `tools.search(query)` or `tools.search({ query, limit })`: keyword match over tool names and descriptions, best first, 8 hits unless you pass a limit (at most 25). Each hit is `{ name, description, signature }`.
- `tools.describe(name)`: the same record for one exact name; an unknown name throws.

The snippet then calls what it found as `tools.<name>(input)`, through the same validation and `gate` as before. A tool whose name is not a JavaScript identifier (common with MCP) is called as `tools["mail.send-now"](input)`, and the prompt says so when there is one. The two lookups are answered by the protocol itself: they do not reach `gate`, do not appear in `RunToolsStep.toolCalls`, and do count toward the executor's `maxToolCalls`. That is deliberate: they only return names and signatures the full prompt would have listed, so there is nothing to approve. The prompt is `buildOnDemandCodePrompt(tools)` (the `systemPrompt` option is not used in this mode), and `searchTools(tools, query, limit)` is exported if you want the same ranking elsewhere. If one of your own tools is named `search` or `describe`, on-demand mode is not entered and the full interface is listed. The default (no threshold) is unchanged. It is measured only on one very small model so far (`qwen3:0.6b`, 200 tools), and there it did worse: on a task that needs one call the model was right in 9 of 10 runs with the full list and in none with on-demand, because it answered without calling the tool (in 3 of the 10 it had found it). Test it with your model; see johnhenry/aimatey#246.

### Security model (read this)

`andboxExecutor` uses andbox's `mode: 'wasm'` only. The snippet runs in QuickJS-ng compiled to WebAssembly, inside a worker thread (Node) or Worker (browser). The engine has no `fetch`, timers, `process`, `require` or imports; its only way out is the tool bridge. Fuel, memory, stack and a wall-clock deadline are enforced, so an infinite loop or allocation bomb ends the snippet and the loop carries on.

What it does not give you:

- It is not a containment guarantee against engine bugs. A bug in QuickJS or the host's WebAssembly engine is outside this package's control, and a worker thread shares the process. For hostile code on a server add OS-level isolation. See andbox's [threat model by mode](https://github.com/johnhenry/andbox#threat-model-by-mode).
- The tools are the whole attack surface. A tool that reads any path or fetches any URL is an escape hatch; validate arguments in the tool and use `gate`.
- Arguments and results cross the boundary as JSON: no `Map`, `Set`, `Date`, typed arrays; `bigint` becomes a string, cycles become `"[Circular]"`, `undefined` becomes `null`. Tool results are converted this way automatically rather than failing.
- Time is still observable (`Date.now()`), and fuel/memory/deadline bound one snippet, not how many the model writes (`maxIterations` does that).
- Treat the snippet's return value as untrusted model-influenced input.
- Browsers need the engine module and `.wasm` served by your app (pass `sandboxOptions: { engineURL, wasmURL }`); see andbox's "Installing the engine".
- Each snippet creates a new worker and QuickJS runtime; expect about 100 ms of fixed overhead per snippet on a typical Linux box.
