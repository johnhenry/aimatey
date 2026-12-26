# @johnhenry/aimatey-testing

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-testing.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-testing)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-testing.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.testing@0.2.2`.

Testing utilities, mocks, and fixtures for aimatey

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-testing
```

## Exports

**Fixture loading** - `loadFixture`, `loadProviderFixtures`, `loadFixtureCollection`,
`findFixtures`, `clearFixtureCache`, `getFixtureCacheStats`, `FIXTURES_DIR`

**Fixture capture** - `captureChat`, `captureStream`, `createCaptureMiddleware`, `bulkCapture`

**Fixture helpers** - `createMockFromFixture`, `createMocksFromFixtures`,
`createConfigurableMock`, `replayStreamWithTiming`, `validateAgainstFixture`,
`extractRequest`, `extractResponse`, `extractChunks`, `collectChunksToResponse`

**Assertions** - `assertValidChatRequest`, `assertValidChatResponse`,
`assertValidStreamChunk`, `assertValidStreamSequence`, `assertValidMessage`,
`assertValidMessageContent`, `assertResponseHasText`, `assertResponseHasToolUse`,
`assertReasonableUsage`

**Builders and extraction** - `buildChatRequest`, `buildMultiTurnRequest`,
`extractTextFromResponse`, `extractToolUsesFromResponse`, `accumulateStreamText`,
`estimateTokens`

**Property-based testing** - `forAll`, `SeededRandom`, `generateChatRequest`,
`generateUserMessage`, `generateAssistantMessage`, `generateSystemMessage`,
`generateTextContent`, `generateParameters`, `shrinkChatRequest`,
`propertyValidRequest`, `propertyMultiTurnAlternates`

**Decision dataset capture** - `createDecisionCapture`, `createMemoryDecisionSink`,
`createFileDecisionSink`, `loadDecisionDataset`, `toCalibrationRuns`, `joinDecisionLines`

**Record/replay backend** - `createReplayBackend`, `createMemoryReplayStore`,
`createFileReplayStore`, `ReplayMissError`, `ReplayedError`, `defaultNormalizeRequest`,
`summarizeReplayRequest`, `serializeCassette`, `parseCassette`, `canonicalize`, `canonicalJson`,
`sha256Hex`, `DEFAULT_SECRET_KEYS`

**Type guards** - `isChatFixture`, `isStreamingFixture`

## Usage

```typescript
import {
  loadFixture,
  createMockFromFixture,
  extractRequest,
  assertValidChatResponse,
} from '@johnhenry/aimatey-testing';

// Replay a recorded provider exchange instead of calling the network
const fixture = await loadFixture('openai', 'chat-basic');
const backend = createMockFromFixture(fixture);

const response = await backend.execute(extractRequest(fixture));
assertValidChatResponse(response);
```

A general-purpose mock backend (not fixture-driven) lives in a different package:
`MockBackendAdapter` from `@johnhenry/aimatey-backend-browser/mock`.

## Record/replay backend

> **Import from the subpaths in plain scripts and browsers.** The root entry of
> `@johnhenry/aimatey-testing` also re-exports the Vitest helpers, so it needs `vitest` installed.
> Everything below is also available without Vitest, in ESM and CJS:
> `@johnhenry/aimatey-testing/replay` (backend, memory store, hashing; browser-safe) and
> `@johnhenry/aimatey-testing/replay/file-store` (`createFileReplayStore`, Node only).

`createReplayBackend` wraps any `BackendAdapter`. Run a suite once in `record` mode against a real
backend, commit the recording, and from then on run it in `replay` mode: offline, deterministic, and
with the wrapped backend never called. It covers `execute` (chat), `executeStream`, `decide` and
`embed`.

```typescript
import { createReplayBackend } from '@johnhenry/aimatey-testing/replay';
import { createFileReplayStore } from '@johnhenry/aimatey-testing/replay/file-store';

const store = createFileReplayStore('tests/cassettes/guard-npc.json');
const backend = createReplayBackend({
  mode: process.env.RECORD ? 'record' : 'replay',
  backend: process.env.RECORD ? realBackend : undefined, // replay needs no backend at all
  store,
});

const bridge = new Bridge(frontend, backend);
await bridge.chat(request);            // served from the cassette in replay mode
for await (const chunk of bridge.chatStream(request)) { /* same chunks, same order */ }
await bridge.decide(state, questions); // choice / score / noul answers, as recorded
```

| Mode | Behaviour |
| --- | --- |
| `replay` (default) | Never calls anything. A request with no recording throws `ReplayMissError`. |
| `record` | Always calls the wrapped backend and stores the outcome. The first recording made for a request replaces whatever the store held for it, so re-recording leaves nothing stale. |
| `auto` | Replays when a recording exists, otherwise calls the wrapped backend and appends the result. |

**The key.** A recording is filed under the SHA-256 (Web Crypto, lowercase hex) of the canonical
JSON of `{ kind, request }`, where `kind` is `chat`, `stream`, `decide` or `embed`. Canonical means
object keys sorted at every level and `undefined`, functions and `AbortSignal`s dropped, so key
order never matters (array order does). Before hashing, the request is normalized: the `stream` flag
and every `metadata` field except `metadata.custom` are removed (`requestId`, `timestamp`,
`providerResponseId`, `provenance`, `warnings`, `principal`), because they change between runs or
name a user and do not change the answer. The `trust` label of a chat message is removed as well,
because no adapter sends it. Everything else is part of the key. `normalize` replaces
that rule:

```typescript
createReplayBackend({
  store,
  // ignore sampling parameters, on top of the defaults
  normalize: (request, { defaultNormalize }) => {
    const { parameters, ...rest } = defaultNormalize(request) as Record<string, unknown>;
    return rest;
  },
});
```

`backend.hashRequest(kind, request)` returns the hash a request would be filed under.

**Repeated requests.** Each hash holds a sequence: the Nth identical call made through one backend
gets the Nth recording. Running past the end is a miss (`onExhausted: 'last'` keeps serving the last
one instead). `backend.reset()` starts the counts over. Recordings are filed in call order, not
completion order, so identical requests issued concurrently still replay to the callers that made
them. A call that fails without being recorded (`recordErrors` off) gives its slot back, so a retry
is paired with the recording that is actually stored next.

**Misses.** `ReplayMissError` (`code: 'REPLAY_MISS'`) carries `hash`, `kind`, `index`, `recorded`
(how many recordings the hash has), the normalized `request`, and a one-line `summary` that is also
in the message:

```
Replay miss for chat request 59a6455c…: no recording exists for it.
  request: chat model=mock-model messages=2 last=user:"Open the gate."
  Record it by running once with mode 'record' (or 'auto').
```

**Byte-identical replay.** What is stored is JSON with sorted keys, and in `record` and `auto` mode
the caller is handed exactly that stored form rather than the wrapped backend's original object. So
`JSON.stringify` of a recording run and of a replay run are the same bytes. Replayed responses are
the recorded ones verbatim, including their `metadata.requestId` and `timestamp`.

**Streams** are stored as their chunk list and replayed in order (`streamChunkDelayMs` paces them;
no timing is recorded). If the consumer stops reading early, the chunks it saw are kept.

**Errors** pass through unrecorded by default. With `recordErrors: true` a thrown error is stored as
`{ name, message, code, details }` and replayed by throwing a `ReplayedError` with those fields (or
whatever `reviveError` builds); a stream that fails part-way replays its chunks and then throws.
While recording, the caller still gets the original error object. Aborts are never recorded.

**Secrets.** Values under keys such as `authorization`, `x-api-key`, `apiKey`, `access_token`,
`password`, `cookie` and `set-cookie` (see `DEFAULT_SECRET_KEYS`; matching ignores case, `-` and
`_`) are replaced by `"[REDACTED]"` in requests, responses, chunks and errors before anything is
hashed or stored. Add keys with `secretKeys`, or rewrite any stored value with
`redact(value, { kind, part })`. Redaction is by key, not by scanning text: a secret pasted into a
message body is still content, so scrub those with `redact`. The request snapshot never contains
`metadata.principal`; a response is stored as the backend returned it apart from redaction.
Because redacted values no longer tell requests apart, two requests that differ only under a secret
key share a recording (intended for API keys, surprising for data such as `state: { password }`);
a decision's question and answer names are exempt, so a question called `password` is kept.

### Stores

A store is `{ get(hash), set(hash, recordings) }`. Two are included:

- `createMemoryReplayStore(cassette?)` - in memory; `serialize()` / `toCassette()` dump it and a
  cassette (object or JSON text) can be passed in. Browser-safe.
- `createFileReplayStore(path)` - one JSON file per cassette (Node). One file rather than one per
  hash, because a suite then maps to a single reviewable artifact, a re-record is one diff, and the
  same file loads unchanged into `createMemoryReplayStore` for a browser run. Use one cassette per
  suite: each write rewrites the file (atomically, via a temp file).

The file is deterministic: keys sorted at every level, two-space indent, trailing newline, so the
bytes do not depend on the order calls were recorded in.

```json
{
  "format": "aimatey-replay",
  "recordings": {
    "<sha256 of the canonical { kind, request }>": [
      {
        "kind": "chat",
        "request": { "messages": [], "parameters": { "model": "mock-model" } },
        "response": { "finishReason": "stop", "message": {}, "metadata": {} }
      }
    ],
    "<another hash>": [
      { "chunks": [{ "sequence": 0, "type": "start" }], "kind": "stream", "request": {} }
    ]
  },
  "version": 1
}
```

Each recording has `kind`, the normalized `request` it was keyed on (for readers and miss
diagnostics; replay does not read it), and one outcome: `response`, `chunks` (optionally with
`error`), or `error`.

### In a browser

`@johnhenry/aimatey-testing/replay` exports everything above except the file store and imports no
Node built-in; the hash uses `crypto.subtle`, so it is the same in Node, browsers and workers. The
file store is also available on its own as `@johnhenry/aimatey-testing/replay/file-store`.

## Decision dataset capture

`createDecisionCapture` records what a `Bridge` decides -- state, questions, answers with
probabilities, model, usage, warnings -- as JSONL, and lets you attach the ground truth later. That
file is the dataset shape fine-tuning loops start from (Cloudflare's RL platform, where AI Gateway
captures a dataset of requests that rollouts, sandbox scoring and a trainer then use; Laya's RLCD).
aimatey does no training: this is the capture half only.

```typescript
import { createDecisionCapture, loadDecisionDataset, toCalibrationRuns } from '@johnhenry/aimatey-testing';

const capture = createDecisionCapture({
  sink: 'data/triage.jsonl', // a path, or any { write, read? } sink
  includeState: true,        // default; false drops the state entirely
  redact: (state) => scrubEmails(state),
});
bridge.useDecision(capture.middleware);

const response = await bridge.decide(ticket, questions);

// later, when the right answer is known:
await capture.recordOutcome(response.metadata.requestId, { team: 'billing', urgent: true });
await capture.flush();

const records = await loadDecisionDataset('data/triage.jsonl'); // or: await capture.records()
const runs = toCalibrationRuns(records); // { urgent: [{ answer, truth }, ...], team: [...] }
```

The file is append-only, one JSON object per line: a decision is `{ requestId, timestamp, backend,
model, state, questions, answers, usage, warnings }`, an outcome is a separate `{ requestId, outcome,
meta? }` line, and the two are joined on read (repeated outcomes for one request merge). Failed
decisions are not recorded, and a failing sink never fails the decision it observes (see `onError`).
`toCalibrationRuns` returns, per question, the `{ answer, truth }` pairs for decisions that have an
outcome, ready for a calibration report. Captured states are real user data: use `redact` or
`includeState: false` before writing them anywhere.

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
