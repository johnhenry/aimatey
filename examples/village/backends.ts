/**
 * The decider and the voice, built on a real `Bridge`.
 *
 * Live, decisions go to the tiering measured in aimatey issue 273: the
 * OpenAI Decisions API first, and chat emulation over a small hosted model
 * for the answers it is unsure of. Everything passes through the
 * record/replay backend of `@johnhenry/aimatey-testing`, so a run can be
 * recorded once and replayed with no key and no network.
 *
 * @module
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { TurnVoice } from '@johnhenry/aimatey-interactions';
// The subpaths, not the package root: the root also exports test helpers
// that import vitest, which cannot load outside a test run.
import {
  createReplayBackend,
  type ReplayBackend,
  type ReplayMode,
  type ReplayStore,
} from '@johnhenry/aimatey-testing/replay';
import { createFileReplayStore } from '@johnhenry/aimatey-testing/replay/file-store';
import type { BackendAdapter, JsonValue } from '@johnhenry/aimatey-types';

const here = dirname(fileURLToPath(import.meta.url));

/** Where the committed recordings live. */
export const CASSETTES = {
  scenarios: join(here, 'cassettes', 'scenarios.json'),
  demo: join(here, 'cassettes', 'demo.json'),
} as const;

/** The chat model behind the emulation tier and the voice. */
export const CHAT_MODEL = 'gpt-6-luna';

export interface LiveBackends {
  /** Answers `decide()`: Decisions API, escalating to chat emulation. */
  readonly decisions: BackendAdapter;
  /** Answers chat, for the voice. */
  readonly chat: BackendAdapter;
}

/**
 * The live backends. Needs `OPENAI_API_KEY`; the key is read from the
 * environment and handed to the adapter, nothing else.
 */
export async function createLiveBackends(
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<LiveBackends> {
  const apiKey = env['OPENAI_API_KEY'];
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set: run in replay mode, or export a key');
  }
  // Loaded here so that a replay run never imports a provider adapter.
  const { OpenAIBackendAdapter } = await import('@johnhenry/aimatey-backend');
  const { createEmulatedDecisionBackend, createEscalatingDecisionBackend } =
    await import('@johnhenry/aimatey-patterns');
  const openai = new OpenAIBackendAdapter({ apiKey });
  const emulated = createEmulatedDecisionBackend(openai, {
    model: CHAT_MODEL,
    // This model accepts only its default temperature.
    temperature: null,
    // The OpenAI adapter sends an output limit as `max_tokens`, which this
    // model rejects (it wants `max_completion_tokens`), so send none.
    maxOutputTokens: null,
    timeoutMs: 60_000,
  });
  const decisions = createEscalatingDecisionBackend([openai, emulated], {
    policy: { choice: { minTopProbability: 0.5, minMargin: 0.1 } },
  });
  return { decisions, chat: openai };
}

/** Response fields that only identify one provider call. Not kept in a cassette. */
const PROVIDER_ID_KEYS = new Set(['raw', 'providerResponseId', 'openaiResponseId']);

function withoutProviderIds(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map(withoutProviderIds);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !PROVIDER_ID_KEYS.has(key))
        .map(([key, inner]) => [key, withoutProviderIds(inner)])
    );
  }
  return value;
}

/** Requests are left alone: they are what a recording is filed under. */
const dropProviderIds = (value: JsonValue, context: { readonly part: string }): JsonValue =>
  context.part === 'response' ? withoutProviderIds(value) : value;

export interface VillageBridges {
  /** Pass as `decider`. */
  readonly decisions: Bridge;
  /** For {@link createVoice}. */
  readonly chat: Bridge;
  readonly replay: { readonly decisions: ReplayBackend; readonly chat: ReplayBackend };
}

/**
 * Two bridges over one cassette: `replay` (default) needs no backend and
 * throws on a request that was never recorded; `record` and `auto` call
 * `live`.
 */
export function createVillageBridges(options: {
  readonly cassette: string | ReplayStore;
  readonly mode?: ReplayMode;
  readonly live?: LiveBackends;
}): VillageBridges {
  const mode = options.mode ?? 'replay';
  if (mode !== 'replay' && !options.live) {
    throw new Error(`mode '${mode}' needs live backends`);
  }
  const store =
    typeof options.cassette === 'string'
      ? createFileReplayStore(options.cassette)
      : options.cassette;
  const decisions = createReplayBackend({
    mode,
    store,
    redact: dropProviderIds,
    ...(options.live ? { backend: options.live.decisions } : {}),
  });
  const chat = createReplayBackend({
    mode,
    store,
    redact: dropProviderIds,
    ...(options.live ? { backend: options.live.chat } : {}),
  });
  return {
    decisions: new Bridge(new OpenAIFrontendAdapter(), decisions),
    chat: new Bridge(new OpenAIFrontendAdapter(), chat),
    replay: { decisions, chat },
  };
}

/**
 * A voice: one short spoken line for a committed event, written by a chat
 * model. It is given only trusted text (the persona and a description built
 * from catalog labels), never what the other party said, and its line is
 * printed and kept nowhere.
 */
export function createVoice(chat: Bridge, model: string = CHAT_MODEL): TurnVoice {
  return async ({ description, persona, signal }) => {
    const response = (await chat.chat(
      {
        model,
        messages: [
          {
            role: 'system',
            content:
              'You write one line of spoken dialogue for a character in a village simulation. Reply with the line only: no quotation marks, no stage directions, at most 20 words.',
          },
          {
            role: 'user',
            content: `${persona ?? ''}\nWhat the character just did: ${description}\nTheir line:`,
          },
        ],
      },
      signal ? { signal } : undefined
    )) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = response.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error('the voice model returned no text');
    }
    return content.trim().replace(/\s+/g, ' ');
  };
}
