/**
 * createEmulatedDecisionBackend tests (#144)
 *
 * Wraps a chat backend so Bridge.decide() works against it through
 * structured output. Opt-in; returns no probabilities. A noul answer is a
 * graded, self-reported probability (#269) unless `noul: 'boolean'`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  createEmulatedDecisionBackend,
  isUnsupportedTemperatureError,
} from '@johnhenry/aimatey-patterns';
import { createErrorFromHttpResponse, ErrorCode } from '@johnhenry/aimatey-errors';
import { supportsDecisions, validateDecisionResponse } from '@johnhenry/aimatey-utils';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRDecisionRequest,
} from '@johnhenry/aimatey-types';

function fakeChat(
  reply: string | ((req: IRChatRequest) => string),
  caps: Partial<BackendAdapter['metadata']['capabilities']> = {}
) {
  const calls: IRChatRequest[] = [];
  const adapter: BackendAdapter & { calls: IRChatRequest[] } = {
    calls,
    metadata: {
      name: 'fake-chat',
      version: '1',
      provider: 'Fake',
      capabilities: {
        streaming: false,
        multiModal: false,
        structuredOutput: 'native',
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
        ...caps,
      },
    },
    async execute(request): Promise<IRChatResponse> {
      calls.push(request);
      const content = typeof reply === 'function' ? reply(request) : reply;
      return {
        message: { role: 'assistant', content },
        finishReason: 'stop',
        usage: { promptTokens: 50, completionTokens: 12, totalTokens: 62 },
        metadata: { ...request.metadata, warnings: undefined },
      };
    },
  };
  return adapter;
}

const questions = {
  team: {
    type: 'choice',
    instructions: 'Which team?',
    criteria: { auth: 'Login problems', billing: 'Charges', other: 'Other' },
  },
  urgent: { type: 'noul', instructions: 'Is it urgent?' },
  severity: {
    type: 'score',
    instructions: 'How severe?',
    criteria: ['low', 'medium', 'high'],
  },
} as const satisfies IRDecisionRequest['questions'];

function req(extra: Partial<IRDecisionRequest> = {}): IRDecisionRequest {
  return {
    state: 'I was charged twice and I need this fixed today!',
    questions,
    metadata: { requestId: 'r1', timestamp: 1 },
    ...extra,
  };
}

const goodReply = JSON.stringify({
  answers: { team: 'billing', urgent: 0.9, severity: 'high' },
});

describe('createEmulatedDecisionBackend', () => {
  it('is a decision backend that declares itself emulated', () => {
    const backend = createEmulatedDecisionBackend(fakeChat(goodReply));
    const caps = backend.metadata.capabilities;
    expect(supportsDecisions(backend)).toBe(true);
    expect(caps.decisions).toBe(true);
    expect(caps.decisionsEmulated).toBe(true);
    expect(caps.decisionTypes).toEqual(['choice', 'score', 'noul']);
    expect(caps.decisionImages).toBe(false);
    expect(backend.metadata.name).toBe('fake-chat-decisions');
    expect(createEmulatedDecisionBackend(fakeChat(goodReply), { name: 'mine' }).metadata.name).toBe(
      'mine'
    );
    // Decision-only: it does not pretend to be a chat backend.
    expect(backend.execute).toBeUndefined();
  });

  it('mirrors the chat backend multiModal flag into decisionImages', () => {
    const backend = createEmulatedDecisionBackend(fakeChat(goodReply, { multiModal: true }));
    expect(backend.metadata.capabilities.decisionImages).toBe(true);
  });

  it('asks all questions in ONE chat call with a schema generated from the questions', async () => {
    const chat = fakeChat(goodReply);
    const backend = createEmulatedDecisionBackend(chat);
    await backend.decide!(req());

    expect(chat.calls).toHaveLength(1);
    const call = chat.calls[0]!;
    expect(call.parameters?.temperature).toBe(0);
    const format = call.responseFormat!;
    expect(format.type).toBe('json_schema');
    expect(format.strict).toBe(true);
    const schema = format.schema as any;
    expect(schema.required).toEqual(['answers']);
    const props = schema.properties.answers.properties;
    expect(props.team).toEqual({ type: 'string', enum: ['auth', 'billing', 'other'] });
    expect(props.urgent).toMatchObject({ type: 'number' });
    // No numeric bounds: strict structured output on some providers rejects them.
    expect(props.urgent).not.toHaveProperty('minimum');
    expect(props.urgent).not.toHaveProperty('maximum');
    expect(props.urgent.description).toMatch(/probability/i);
    expect(props.severity).toEqual({ type: 'string', enum: ['low', 'medium', 'high'] });
    expect(schema.properties.answers.required).toEqual(['team', 'urgent', 'severity']);
    expect(schema.additionalProperties).toBe(false);

    // The state is delimited as data, and the system message says so.
    const system = call.messages.find((m) => m.role === 'system')!;
    expect(String(system.content)).toMatch(/data/i);
    const user = call.messages.find((m) => m.role === 'user')!;
    expect(JSON.stringify(user.content)).toContain('charged twice');
    expect(JSON.stringify(user.content)).toContain('Login problems');
  });

  it('returns IR answers with no probabilities or confidence, usage and provider', async () => {
    const chat = fakeChat(goodReply);
    const backend = createEmulatedDecisionBackend(chat);
    const request = req();
    const response = await backend.decide!(request);

    expect(response.answers).toEqual({
      team: { type: 'choice', value: 'billing' },
      urgent: { type: 'noul', value: 0.9 },
      severity: { type: 'score', value: 2 },
    });
    for (const answer of Object.values(response.answers)) {
      expect('probabilities' in answer).toBe(false);
      expect('confidence' in answer).toBe(false);
    }
    expect(response.usage).toEqual({ inputTokens: 50, outputTokens: 12 });
    expect(response.provider).toBe('fake-chat');
    expect(validateDecisionResponse(request, response)).toEqual([]);
  });

  it('marks every response with a capability warning', async () => {
    const response = await createEmulatedDecisionBackend(fakeChat(goodReply)).decide!(req());
    const warning = response.metadata.warnings?.find((w) => /emulat/i.test(w.message));
    expect(warning).toBeDefined();
    expect(warning!.category).toBe('capability-emulated');
    expect(warning!.message).toMatch(/no calibrated probabilities/i);
  });

  it('populates reasoning when includeReasoning is set, and asks for it in the schema', async () => {
    const chat = fakeChat(
      JSON.stringify({
        answers: {
          team: { reasoning: 'double charge', answer: 'billing' },
          urgent: { reasoning: 'today', answer: true },
          severity: { reasoning: 'money', answer: 'medium' },
        },
      })
    );
    const backend = createEmulatedDecisionBackend(chat, { includeReasoning: true });
    const response = await backend.decide!(req());
    expect(response.answers.team).toEqual({
      type: 'choice',
      value: 'billing',
      reasoning: 'double charge',
    });
    expect(response.answers.severity).toEqual({ type: 'score', value: 1, reasoning: 'money' });
    const team = (chat.calls[0]!.responseFormat!.schema as any).properties.answers.properties.team;
    expect(team.properties.reasoning).toEqual({ type: 'string' });
    expect(team.properties.answer).toEqual({ type: 'string', enum: ['auth', 'billing', 'other'] });
    expect(team.required).toEqual(['reasoning', 'answer']);
  });

  it('parses defensively: fenced JSON and surrounding prose', async () => {
    const wrapped = 'Sure!\n```json\n' + goodReply + '\n```\nHope that helps.';
    const response = await createEmulatedDecisionBackend(
      fakeChat(wrapped, { structuredOutput: 'fallback' })
    ).decide!(req());
    expect(response.answers.team).toEqual({ type: 'choice', value: 'billing' });
  });

  it('adds a strict JSON instruction when the chat backend only has fallback structured output', async () => {
    const chat = fakeChat(goodReply, { structuredOutput: 'fallback' });
    await createEmulatedDecisionBackend(chat).decide!(req());
    const system = String(chat.calls[0]!.messages.find((m) => m.role === 'system')!.content);
    expect(system).toMatch(/only (a )?JSON|JSON only/i);
  });

  it('adds the same instruction when structuredOutput is not declared at all', async () => {
    const chat = fakeChat(goodReply);
    (chat.metadata.capabilities as any).structuredOutput = undefined;
    await createEmulatedDecisionBackend(chat).decide!(req());
    const system = String(chat.calls[0]!.messages.find((m) => m.role === 'system')!.content);
    expect(system).toMatch(/only (a )?JSON|JSON only/i);
  });

  it('rejects a choice outside the enum, naming the question', async () => {
    const bad = JSON.stringify({ answers: { team: 'sales', urgent: true, severity: 'low' } });
    await expect(createEmulatedDecisionBackend(fakeChat(bad)).decide!(req())).rejects.toThrow(
      /'team'.*sales/s
    );
  });

  it('rejects a score label outside the levels, naming the question', async () => {
    const bad = JSON.stringify({ answers: { team: 'auth', urgent: true, severity: 'extreme' } });
    await expect(createEmulatedDecisionBackend(fakeChat(bad)).decide!(req())).rejects.toThrow(
      /'severity'/
    );
  });

  it('rejects a noul answer that is not a probability, naming the question', async () => {
    const bad = JSON.stringify({ answers: { team: 'auth', urgent: 'yes', severity: 'low' } });
    await expect(createEmulatedDecisionBackend(fakeChat(bad)).decide!(req())).rejects.toThrow(
      /'urgent'/
    );
  });

  it('rejects a missing answer, naming the question', async () => {
    const bad = JSON.stringify({ answers: { team: 'auth', urgent: true } });
    await expect(createEmulatedDecisionBackend(fakeChat(bad)).decide!(req())).rejects.toThrow(
      /'severity'/
    );
  });

  it('rejects unparseable output', async () => {
    await expect(
      createEmulatedDecisionBackend(fakeChat('I cannot do that.')).decide!(req())
    ).rejects.toThrow(/JSON/);
  });

  it('disambiguates duplicate score labels with their index', async () => {
    const chat = fakeChat((r) => {
      const levels = (r.responseFormat!.schema as any).properties.answers.properties.s.enum;
      return JSON.stringify({ answers: { s: levels[1] } });
    });
    const response = await createEmulatedDecisionBackend(chat).decide!(
      req({ questions: { s: { type: 'score', instructions: 'x', criteria: ['ok', 'ok', 'bad'] } } })
    );
    expect(response.answers.s).toEqual({ type: 'score', value: 1 });
  });

  it('passes images to a multimodal chat backend as image parts', async () => {
    const chat = fakeChat(goodReply, { multiModal: true });
    const image = { type: 'image', source: { type: 'url', url: 'https://x/y.png' } } as const;
    await createEmulatedDecisionBackend(chat).decide!(req({ images: [image] }));
    const user = chat.calls[0]!.messages.find((m) => m.role === 'user')!;
    expect(Array.isArray(user.content)).toBe(true);
    expect((user.content as any[]).some((b) => b.type === 'image')).toBe(true);
  });

  it('warns that images were dropped when the chat backend is text-only', async () => {
    const chat = fakeChat(goodReply);
    const image = { type: 'image', source: { type: 'url', url: 'https://x/y.png' } } as const;
    const response = await createEmulatedDecisionBackend(chat).decide!(req({ images: [image] }));
    const user = chat.calls[0]!.messages.find((m) => m.role === 'user')!;
    expect(JSON.stringify(user.content)).not.toContain('image');
    expect(response.metadata.warnings?.some((w) => w.field === 'images')).toBe(true);
  });

  it('uses parameters.model, then opts.model, for the chat call', async () => {
    const chat = fakeChat(goodReply);
    await createEmulatedDecisionBackend(chat, { model: 'small' }).decide!(req());
    expect(chat.calls[0]!.parameters?.model).toBe('small');
    await createEmulatedDecisionBackend(chat, { model: 'small' }).decide!(
      req({ parameters: { model: 'big' } })
    );
    expect(chat.calls[1]!.parameters?.model).toBe('big');
  });

  it('accepts a custom system prompt', async () => {
    const chat = fakeChat(goodReply);
    await createEmulatedDecisionBackend(chat, { systemPrompt: 'CUSTOM-SYSTEM' }).decide!(req());
    expect(String(chat.calls[0]!.messages[0]!.content)).toContain('CUSTOM-SYSTEM');
  });

  it('bounds concurrent chat calls across decide() calls', async () => {
    let inFlight = 0;
    let peak = 0;
    const chat = fakeChat(goodReply);
    const original = chat.execute!.bind(chat);
    chat.execute = async (r, s) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((res) => setTimeout(res, 5));
      inFlight--;
      return original(r, s);
    };
    const backend = createEmulatedDecisionBackend(chat, { concurrency: 2 });
    await Promise.all(Array.from({ length: 6 }, () => backend.decide!(req())));
    expect(peak).toBe(2);
  });

  it('propagates the abort signal to the chat backend', async () => {
    const chat = fakeChat(goodReply);
    let seen: AbortSignal | undefined;
    const original = chat.execute!.bind(chat);
    chat.execute = (r, s) => {
      seen = s;
      return original(r, s);
    };
    const controller = new AbortController();
    await createEmulatedDecisionBackend(chat).decide!(req(), controller.signal);
    expect(seen).toBe(controller.signal);
  });

  it('delegates estimateDecisionCost to the chat backend estimateCost', async () => {
    const chat = fakeChat(goodReply);
    chat.estimateCost = async (r) => {
      expect(r.responseFormat).toBeDefined();
      return 0.5;
    };
    expect(await createEmulatedDecisionBackend(chat).estimateDecisionCost!(req())).toBe(0.5);
    expect(
      await createEmulatedDecisionBackend(fakeChat(goodReply)).estimateDecisionCost!(req())
    ).toBeNull();
  });

  it('refuses a backend with no chat support', () => {
    const decisionOnly = { metadata: fakeChat('').metadata } as BackendAdapter;
    expect(() => createEmulatedDecisionBackend(decisionOnly)).toThrow(/chat/i);
  });

  it('works through Bridge.decide() and never changes what Bridge does by default', async () => {
    const chat = fakeChat(goodReply);
    const bridge = new Bridge(new OpenAIFrontendAdapter(), createEmulatedDecisionBackend(chat));
    const response = await bridge.decide('I was charged twice', questions);
    expect(response.answers.team).toEqual({ type: 'choice', value: 'billing' });

    // A plain chat backend is still not silently emulated.
    const plain = new Bridge(new OpenAIFrontendAdapter(), fakeChat(goodReply));
    await expect(plain.decide('x', questions)).rejects.toThrow(/does not support typed decisions/);
  });
});

// ----------------------------------------------------------------------------
// Live: local Ollama (0.35.1) with qwen2.5:3b. Run with OLLAMA_LIVE=1.
// ----------------------------------------------------------------------------
describe.skipIf(process.env.OLLAMA_LIVE !== '1')(
  'emulated decisions on local Ollama (live)',
  () => {
    it('answers choice + noul + score through Bridge.decide()', async () => {
      const { OllamaBackendAdapter } = await import('@johnhenry/aimatey-backend');
      const { writeFileSync, mkdirSync } = await import('node:fs');
      const chat = new OllamaBackendAdapter({ baseURL: 'http://localhost:11434' });
      const backend = createEmulatedDecisionBackend(chat, {
        model: 'qwen2.5:3b',
      });
      const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
      const state =
        'Subject: charged twice!! Hi, my card was billed two times for the October plan and I am locked out of my account too. Please fix today.';
      const response = await bridge.decide(state, questions, {
        signal: AbortSignal.timeout(600_000),
      });

      const team = response.answers.team!;
      expect(team.type).toBe('choice');
      expect(['auth', 'billing', 'other']).toContain(team.value);
      expect(response.answers.urgent!.type).toBe('noul');
      expect([0, 1]).toContain(response.answers.urgent!.value);
      const severity = response.answers.severity!;
      expect(severity.type).toBe('score');
      expect([0, 1, 2]).toContain(severity.value);
      expect(response.metadata.warnings?.some((w) => /emulat/i.test(w.message))).toBe(true);

      mkdirSync('fixtures/decisions', { recursive: true });
      writeFileSync(
        'fixtures/decisions/ollama-qwen2.5-3b-emulated-triage.json',
        JSON.stringify(
          {
            metadata: {
              provider: 'ollama',
              scenario: 'emulated-decision-triage',
              model: 'qwen2.5:3b',
              ollamaVersion: '0.35.1',
              capturedAt: new Date().toISOString(),
              description:
                'createEmulatedDecisionBackend over OllamaBackendAdapter: choice + noul + score through Bridge.decide()',
            },
            request: { state, questions },
            response: { answers: response.answers, usage: response.usage, model: response.model },
          },
          null,
          2
        ) + '\n'
      );
    }, 630_000); // a CPU-only box under load generates a few tokens per minute
  }
);

describe('createEmulatedDecisionBackend: coercing chat-model output (#160)', () => {
  const decideWith = (answersObj: Record<string, unknown>, r = req()) =>
    createEmulatedDecisionBackend(fakeChat(JSON.stringify({ answers: answersObj }))).decide!(r);

  it('accepts the live payload: a noul answered with the string "true"', async () => {
    const res = await decideWith({ team: 'billing', urgent: 'true', severity: 'high' });
    expect(res.answers.urgent).toEqual({ type: 'noul', value: 1 });
    expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBe(true);
  });

  it('accepts "false", any case, padded, and 1/0', async () => {
    for (const [given, want] of [
      ['false', 0],
      ['FALSE', 0],
      [' True ', 1],
      [1, 1],
      [0, 0],
      ['1', 1],
      ['0', 0],
    ] as const) {
      const res = await decideWith({ team: 'auth', urgent: given, severity: 'low' });
      expect(res.answers.urgent).toEqual({ type: 'noul', value: want });
    }
  });

  it('still rejects an unrelated noul answer', async () => {
    await expect(decideWith({ team: 'auth', urgent: 'maybe', severity: 'low' })).rejects.toThrow(
      /'urgent'/
    );
    await expect(decideWith({ team: 'auth', urgent: 2, severity: 'low' })).rejects.toThrow(
      /'urgent'/
    );
  });

  it('accepts a numeric string or number as a score index', async () => {
    const a = await decideWith({ team: 'auth', urgent: true, severity: '2' });
    expect(a.answers.severity).toEqual({ type: 'score', value: 2 });
    const b = await decideWith({ team: 'auth', urgent: true, severity: 0 });
    expect(b.answers.severity).toEqual({ type: 'score', value: 0 });
    expect(a.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBe(true);
  });

  it('rejects an out-of-range or fractional score index', async () => {
    await expect(decideWith({ team: 'auth', urgent: true, severity: '3' })).rejects.toThrow(
      /'severity'/
    );
    await expect(decideWith({ team: 'auth', urgent: true, severity: 1.5 })).rejects.toThrow(
      /'severity'/
    );
  });

  it('prefers an exact score label over index interpretation', async () => {
    const r = req({
      questions: { s: { type: 'score', instructions: 's', criteria: ['1', '0', '2'] } },
    });
    const res = await decideWith({ s: '0' }, r);
    expect(res.answers.s).toEqual({ type: 'score', value: 1 }); // label "0" is index 1
    expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBeFalsy();
  });

  it('matches a choice value trimmed and case-insensitively when not exact', async () => {
    const res = await decideWith({ team: ' Billing ', urgent: true, severity: 'low' });
    expect(res.answers.team).toEqual({ type: 'choice', value: 'billing' });
    expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBe(true);
  });

  it('prefers the exact choice key when keys differ only by case', async () => {
    const r = req({
      questions: { c: { type: 'choice', instructions: 'c', criteria: { A: 'upper', a: 'lower' } } },
    });
    const res = await decideWith({ c: 'a' }, r);
    expect(res.answers.c).toEqual({ type: 'choice', value: 'a' });
  });

  it('rejects an ambiguous inexact choice match', async () => {
    const r = req({
      questions: { c: { type: 'choice', instructions: 'c', criteria: { A: 'upper', a: 'lower' } } },
    });
    await expect(decideWith({ c: ' a ' }, r)).rejects.toThrow(/'c'/);
  });

  it('adds no malformed warning when nothing needed coercing', async () => {
    const res = await createEmulatedDecisionBackend(fakeChat(goodReply)).decide!(req());
    expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBeFalsy();
  });

  it('coerces inside {reasoning, answer} objects too', async () => {
    const chat = fakeChat(
      JSON.stringify({
        answers: {
          team: { reasoning: 'r', answer: 'AUTH' },
          urgent: { reasoning: 'r', answer: 'true' },
          severity: { reasoning: 'r', answer: '1' },
        },
      })
    );
    const res = await createEmulatedDecisionBackend(chat, { includeReasoning: true }).decide!(
      req()
    );
    expect(res.answers.urgent).toMatchObject({ type: 'noul', value: 1 });
    expect(res.answers.severity).toMatchObject({ type: 'score', value: 1 });
  });
});

describe('createEmulatedDecisionBackend: graded noul (#269)', () => {
  const noulOnly = {
    urgent: { type: 'noul', instructions: 'Is it urgent?' },
  } as const satisfies IRDecisionRequest['questions'];
  const decideNoul = (
    value: unknown,
    opts: Parameters<typeof createEmulatedDecisionBackend>[1] = {}
  ) =>
    createEmulatedDecisionBackend(fakeChat(JSON.stringify({ answers: { urgent: value } })), opts)
      .decide!(req({ questions: noulOnly }));

  it('returns the reported probability as the value, not a hard 0 or 1', async () => {
    for (const p of [0, 0.07, 0.35, 0.5, 0.82, 1]) {
      const res = await decideNoul(p);
      expect(res.answers.urgent).toEqual({ type: 'noul', value: p });
      expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBeFalsy();
      // Still a valid IR response.
      expect(
        validateDecisionResponse(req({ questions: noulOnly }), res).filter(
          (w) => w.severity === 'error'
        )
      ).toEqual([]);
    }
  });

  it('tells the model what the number means, in the question and the schema', async () => {
    const chat = fakeChat(JSON.stringify({ answers: { urgent: 0.4 } }));
    await createEmulatedDecisionBackend(chat).decide!(req({ questions: noulOnly }));
    const call = chat.calls[0]!;
    const user = JSON.parse(String(call.messages.find((m) => m.role === 'user')!.content));
    expect(user.questions.urgent.type).toBe('yes_no_probability');
    expect(user.questions.urgent.answer_with).toMatch(/0 to 1/);
    const schema = call.responseFormat!.schema as any;
    expect(schema.properties.answers.properties.urgent.type).toBe('number');
  });

  it('still adds no confidence: the value is an estimate, and the warning says so', async () => {
    const res = await decideNoul(0.6);
    expect('confidence' in res.answers.urgent!).toBe(false);
    const emulated = res.metadata.warnings!.find((w) => w.category === 'capability-emulated')!;
    expect(emulated.message).toMatch(/not a calibrated/);
  });

  it('coerces a boolean, a numeric string and a signed percentage, with a warning', async () => {
    for (const [given, want] of [
      [true, 1],
      [false, 0],
      ['true', 1],
      [' FALSE ', 0],
      ['0.25', 0.25],
      ['.5', 0.5],
      ['85%', 0.85],
      ['100 %', 1],
    ] as const) {
      const res = await decideNoul(given);
      expect(res.answers.urgent).toEqual({ type: 'noul', value: want });
      expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBe(true);
    }
  });

  it('rejects anything outside [0, 1] rather than guessing', async () => {
    for (const bad of [1.5, 85, -0.1, '2', '150%', 'maybe', 'yes', null, [0.5], Number.NaN]) {
      await expect(decideNoul(bad)).rejects.toThrow(/'urgent'.*probability/s);
    }
  });

  it('carries reasoning alongside the graded value', async () => {
    const chat = fakeChat(
      JSON.stringify({ answers: { urgent: { reasoning: 'says today', answer: 0.8 } } })
    );
    const res = await createEmulatedDecisionBackend(chat, { includeReasoning: true }).decide!(
      req({ questions: noulOnly })
    );
    expect(res.answers.urgent).toEqual({ type: 'noul', value: 0.8, reasoning: 'says today' });
  });

  describe("noul: 'boolean' keeps the hard 0/1 behaviour", () => {
    it('asks for a boolean and answers exactly 0 or 1', async () => {
      const chat = fakeChat(JSON.stringify({ answers: { urgent: true } }));
      const res = await createEmulatedDecisionBackend(chat, { noul: 'boolean' }).decide!(
        req({ questions: noulOnly })
      );
      const schema = chat.calls[0]!.responseFormat!.schema as any;
      expect(schema.properties.answers.properties.urgent).toEqual({ type: 'boolean' });
      const user = JSON.parse(
        String(chat.calls[0]!.messages.find((m) => m.role === 'user')!.content)
      );
      expect(user.questions.urgent.type).toBe('yes_no');
      expect(res.answers.urgent).toEqual({ type: 'noul', value: 1 });
      expect(res.metadata.warnings?.some((w) => w.category === 'response-malformed')).toBeFalsy();
      expect((await decideNoul(false, { noul: 'boolean' })).answers.urgent).toEqual({
        type: 'noul',
        value: 0,
      });
    });

    it('coerces "true" and 1/0 as before, and rejects a fraction', async () => {
      expect((await decideNoul('true', { noul: 'boolean' })).answers.urgent).toEqual({
        type: 'noul',
        value: 1,
      });
      expect((await decideNoul(0, { noul: 'boolean' })).answers.urgent).toEqual({
        type: 'noul',
        value: 0,
      });
      await expect(decideNoul(0.7, { noul: 'boolean' })).rejects.toThrow(/'urgent'/);
    });
  });

  it('rejects an unknown noul mode', () => {
    expect(() =>
      createEmulatedDecisionBackend(fakeChat('{}'), { noul: 'graded' as never })
    ).toThrow(/noul/);
  });
});

describe('createEmulatedDecisionBackend: call parameters (#283)', () => {
  /** The 400 an OpenAI-shaped API returns when a model takes only its default temperature. */
  function temperatureRejection() {
    return createErrorFromHttpResponse(
      400,
      '',
      {
        error: {
          message:
            "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
          type: 'invalid_request_error',
          param: 'temperature',
          code: 'unsupported_value',
        },
      },
      { backend: 'fake-chat' }
    );
  }

  /** A chat backend that rejects any call carrying a temperature for the listed models. */
  function pickyChat(rejectFor: (model: string | undefined) => boolean = () => true) {
    const chat = fakeChat(goodReply);
    const execute = chat.execute!.bind(chat);
    chat.execute = async (request, signal) => {
      if (request.parameters?.temperature !== undefined && rejectFor(request.parameters.model)) {
        chat.calls.push(request);
        throw temperatureRejection();
      }
      return execute(request, signal);
    };
    return chat;
  }

  const unsupported = (res: { metadata: { warnings?: readonly { category: string }[] } }) =>
    (res.metadata.warnings ?? []).filter((w) => w.category === 'parameter-unsupported');

  describe('temperature', () => {
    it('sends 0 by default and the configured value otherwise', async () => {
      const chat = fakeChat(goodReply);
      const res = await createEmulatedDecisionBackend(chat).decide!(req());
      expect(chat.calls[0]!.parameters?.temperature).toBe(0);
      expect(unsupported(res)).toHaveLength(0);

      const warm = fakeChat(goodReply);
      await createEmulatedDecisionBackend(warm, { temperature: 0.7 }).decide!(req());
      expect(warm.calls[0]!.parameters?.temperature).toBe(0.7);
    });

    it('null sends no temperature at all, and adds no warning', async () => {
      const chat = fakeChat(goodReply);
      const res = await createEmulatedDecisionBackend(chat, { temperature: null }).decide!(req());
      expect(chat.calls).toHaveLength(1);
      expect(chat.calls[0]!.parameters).not.toHaveProperty('temperature');
      expect(unsupported(res)).toHaveLength(0);
    });

    it('sends none when the chat backend declares supportsTemperature: false', async () => {
      const chat = fakeChat(goodReply, { supportsTemperature: false });
      const res = await createEmulatedDecisionBackend(chat).decide!(req());
      expect(chat.calls).toHaveLength(1);
      expect(chat.calls[0]!.parameters).not.toHaveProperty('temperature');
      expect(unsupported(res)).toMatchObject([
        { field: 'parameters.temperature', originalValue: 0, source: 'fake-chat-decisions' },
      ]);
    });

    it('retries once without temperature when the backend rejects it, and remembers', async () => {
      const chat = pickyChat();
      const backend = createEmulatedDecisionBackend(chat, { model: 'luna' });

      const first = await backend.decide!(req());
      expect(first.answers.team).toEqual({ type: 'choice', value: 'billing' });
      expect(chat.calls).toHaveLength(2);
      expect(chat.calls[0]!.parameters?.temperature).toBe(0);
      expect(chat.calls[1]!.parameters).not.toHaveProperty('temperature');
      expect(chat.calls[1]!.parameters?.model).toBe('luna');
      expect(unsupported(first)).toMatchObject([
        { severity: 'info', field: 'parameters.temperature', originalValue: 0 },
      ]);
      expect(unsupported(first)[0]).toHaveProperty('message', expect.stringMatching(/'luna'/));

      // Remembered: the next decision makes one call, without the parameter.
      const second = await backend.decide!(req());
      expect(chat.calls).toHaveLength(3);
      expect(chat.calls[2]!.parameters).not.toHaveProperty('temperature');
      expect(unsupported(second)).toHaveLength(1);
    });

    it('remembers per model, not for the whole backend', async () => {
      const chat = pickyChat((model) => model === 'luna');
      const backend = createEmulatedDecisionBackend(chat, { model: 'luna' });
      await backend.decide!(req());
      expect(chat.calls).toHaveLength(2);

      const other = await backend.decide!(req({ parameters: { model: 'mini' } }));
      expect(chat.calls).toHaveLength(3);
      expect(chat.calls[2]!.parameters).toMatchObject({ model: 'mini', temperature: 0 });
      expect(unsupported(other)).toHaveLength(0);
    });

    it('retries only once: a second rejection is the error', async () => {
      const chat = fakeChat(goodReply);
      chat.execute = async (request) => {
        chat.calls.push(request);
        throw temperatureRejection();
      };
      await expect(createEmulatedDecisionBackend(chat).decide!(req())).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(chat.calls).toHaveLength(2);
    });

    it('does not retry an unrelated error', async () => {
      const chat = fakeChat(goodReply);
      chat.execute = async (request) => {
        chat.calls.push(request);
        throw createErrorFromHttpResponse(
          400,
          '',
          { error: { message: 'Invalid schema for response_format', param: 'response_format' } },
          { backend: 'fake-chat' }
        );
      };
      await expect(createEmulatedDecisionBackend(chat).decide!(req())).rejects.toThrow(
        /response_format/
      );
      expect(chat.calls).toHaveLength(1);
    });

    it('rejects a non-numeric temperature', () => {
      expect(() =>
        createEmulatedDecisionBackend(fakeChat('{}'), { temperature: 'low' as never })
      ).toThrow(/temperature/);
    });
  });

  describe('a rejected temperature VALUE is not an unsupported parameter', () => {
    const outOfRange = () =>
      createErrorFromHttpResponse(
        400,
        '',
        {
          error: {
            message: 'Invalid temperature: must be between 0 and 2.',
            type: 'invalid_request_error',
            param: 'temperature',
            code: 'decimal_above_max_value',
          },
        },
        { backend: 'fake-chat' }
      );

    it('is not recognised as unsupported, with or without a code', () => {
      expect(isUnsupportedTemperatureError(outOfRange())).toBe(false);
      expect(
        isUnsupportedTemperatureError(
          createErrorFromHttpResponse(
            400,
            '',
            { error: { message: 'temperature must be at most 1', param: 'temperature' } },
            { backend: 'x' }
          )
        )
      ).toBe(false);
    });

    it('surfaces to the caller instead of being retried without the setting', async () => {
      const chat = fakeChat(goodReply);
      chat.execute = async (request) => {
        chat.calls.push(request);
        throw outOfRange();
      };
      await expect(
        createEmulatedDecisionBackend(chat, { temperature: 5 }).decide!(req())
      ).rejects.toThrow(/between 0 and 2/);
      expect(chat.calls).toHaveLength(1);
    });
  });

  describe('output-token limit rejected as unsupported', () => {
    const maxTokensRejection = () =>
      createErrorFromHttpResponse(
        400,
        '',
        {
          error: {
            message:
              "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
            type: 'invalid_request_error',
            param: 'max_tokens',
            code: 'unsupported_parameter',
          },
        },
        { backend: 'fake-chat' }
      );

    function pickyLimit(rejectFor: (model: string | undefined) => boolean = () => true) {
      const chat = fakeChat(goodReply);
      const execute = chat.execute!.bind(chat);
      chat.execute = async (request, signal) => {
        if (request.parameters?.maxTokens !== undefined && rejectFor(request.parameters.model)) {
          chat.calls.push(request);
          throw maxTokensRejection();
        }
        return execute(request, signal);
      };
      return chat;
    }

    it('retries once without the limit, warns, and remembers per model', async () => {
      const chat = pickyLimit((model) => model === 'luna');
      const backend = createEmulatedDecisionBackend(chat, { model: 'luna' });

      const first = await backend.decide!(req());
      expect(first.answers.team).toEqual({ type: 'choice', value: 'billing' });
      expect(chat.calls).toHaveLength(2);
      expect(chat.calls[0]!.parameters?.maxTokens).toBeGreaterThan(0);
      expect(chat.calls[1]!.parameters).not.toHaveProperty('maxTokens');
      expect(chat.calls[1]!.parameters?.temperature).toBe(0);
      expect(unsupported(first)).toMatchObject([
        { severity: 'info', field: 'parameters.maxTokens' },
      ]);

      await backend.decide!(req());
      expect(chat.calls).toHaveLength(3);
      expect(chat.calls[2]!.parameters).not.toHaveProperty('maxTokens');

      const other = await backend.decide!(req({ parameters: { model: 'mini' } }));
      expect(chat.calls[3]!.parameters).toMatchObject({ model: 'mini' });
      expect(chat.calls[3]!.parameters?.maxTokens).toBeGreaterThan(0);
      expect(unsupported(other)).toHaveLength(0);
    });

    it('drops both parameters when both are refused, in at most two retries', async () => {
      const chat = fakeChat(goodReply);
      const execute = chat.execute!.bind(chat);
      chat.execute = async (request, signal) => {
        if (request.parameters?.temperature !== undefined) {
          chat.calls.push(request);
          throw temperatureRejection();
        }
        if (request.parameters?.maxTokens !== undefined) {
          chat.calls.push(request);
          throw maxTokensRejection();
        }
        return execute(request, signal);
      };
      const res = await createEmulatedDecisionBackend(chat).decide!(req());
      expect(chat.calls).toHaveLength(3);
      expect(unsupported(res).map((w) => (w as { field?: string }).field)).toEqual([
        'parameters.temperature',
        'parameters.maxTokens',
      ]);
    });

    it('retries only once: a persistent rejection is the error', async () => {
      const chat = fakeChat(goodReply);
      chat.execute = async (request) => {
        chat.calls.push(request);
        throw maxTokensRejection();
      };
      await expect(createEmulatedDecisionBackend(chat).decide!(req())).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(chat.calls).toHaveLength(2);
    });

    it('does not retry a limit that is too large, or send a limit set to null', async () => {
      const tooLarge = fakeChat(goodReply);
      tooLarge.execute = async (request) => {
        tooLarge.calls.push(request);
        throw createErrorFromHttpResponse(
          400,
          '',
          {
            error: {
              message: 'max_tokens is too large: 999999. This model supports at most 16384.',
              param: 'max_tokens',
            },
          },
          { backend: 'fake-chat' }
        );
      };
      await expect(
        createEmulatedDecisionBackend(tooLarge, { maxOutputTokens: 999999 }).decide!(req())
      ).rejects.toThrow(/too large/);
      expect(tooLarge.calls).toHaveLength(1);

      const none = pickyLimit();
      await createEmulatedDecisionBackend(none, { maxOutputTokens: null }).decide!(req());
      expect(none.calls).toHaveLength(1);
    });
  });

  describe('isUnsupportedTemperatureError', () => {
    const http = (status: number, body: unknown) =>
      createErrorFromHttpResponse(status, '', body, { backend: 'x' });

    it("reads the provider's structured param", () => {
      expect(isUnsupportedTemperatureError(temperatureRejection())).toBe(true);
      // The param decides even when the message does not say why.
      expect(
        isUnsupportedTemperatureError(
          http(400, { error: { message: 'Bad value', param: 'temperature' } })
        )
      ).toBe(true);
    });

    it("falls back to the provider's message when there is no param", () => {
      expect(
        isUnsupportedTemperatureError(
          http(400, { error: { message: '`temperature` is deprecated for this model.' } })
        )
      ).toBe(true);
      expect(
        isUnsupportedTemperatureError(
          http(422, { message: 'Unsupported parameter: temperature is not supported' })
        )
      ).toBe(true);
    });

    it('is false for other parameters, other statuses and non-errors', () => {
      expect(
        isUnsupportedTemperatureError(
          http(400, { error: { message: 'max_tokens is not supported', param: 'max_tokens' } })
        )
      ).toBe(false);
      // Mentions temperature, but is not a refusal of the parameter.
      expect(
        isUnsupportedTemperatureError(
          http(400, { error: { message: 'Prompt about room temperature was too long' } })
        )
      ).toBe(false);
      // Right words, wrong kind of failure.
      expect(
        isUnsupportedTemperatureError(
          http(500, { error: { message: 'temperature is not supported', param: 'temperature' } })
        )
      ).toBe(false);
      expect(
        isUnsupportedTemperatureError(
          http(429, { error: { message: 'temperature is not supported' } })
        )
      ).toBe(false);
      expect(isUnsupportedTemperatureError(new Error('temperature is not supported'))).toBe(false);
      expect(isUnsupportedTemperatureError(undefined)).toBe(false);
      expect(isUnsupportedTemperatureError('temperature is not supported')).toBe(false);
    });

    it('accepts a validation-class error with no HTTP status (a local backend)', () => {
      const error = Object.assign(new Error('temperature is not supported by this model'), {
        code: ErrorCode.UNSUPPORTED_FEATURE,
      });
      expect(isUnsupportedTemperatureError(error)).toBe(true);
    });
  });

  describe('maxOutputTokens', () => {
    it('sends a default limit sized to the questions, larger with reasoning', async () => {
      const plain = fakeChat(goodReply);
      await createEmulatedDecisionBackend(plain).decide!(req());
      const base = plain.calls[0]!.parameters?.maxTokens;
      expect(base).toBeGreaterThanOrEqual(4096);
      expect(base).toBeLessThan(5000);

      const reasoned = fakeChat(
        JSON.stringify({
          answers: {
            team: { reasoning: 'r', answer: 'billing' },
            urgent: { reasoning: 'r', answer: 0.9 },
            severity: { reasoning: 'r', answer: 'high' },
          },
        })
      );
      await createEmulatedDecisionBackend(reasoned, { includeReasoning: true }).decide!(req());
      // 256 more per question.
      expect(reasoned.calls[0]!.parameters?.maxTokens).toBe(base! + 3 * 256);
    });

    it('grows with the number of questions and the length of the options', async () => {
      const one = fakeChat(JSON.stringify({ answers: { urgent: 0.5 } }));
      await createEmulatedDecisionBackend(one).decide!(
        req({ questions: { urgent: questions.urgent } })
      );
      const long = fakeChat(JSON.stringify({ answers: { pick: 'a' } }));
      await createEmulatedDecisionBackend(long).decide!(
        req({
          questions: {
            pick: {
              type: 'choice',
              instructions: 'Which?',
              criteria: { a: 'A', ['x'.repeat(400)]: 'B' },
            },
          },
        })
      );
      const three = fakeChat(goodReply);
      await createEmulatedDecisionBackend(three).decide!(req());

      const small = one.calls[0]!.parameters!.maxTokens!;
      expect(three.calls[0]!.parameters!.maxTokens!).toBeGreaterThan(small);
      expect(long.calls[0]!.parameters!.maxTokens!).toBeGreaterThanOrEqual(small + 150);
    });

    it('sends the configured limit, and none for null', async () => {
      const set = fakeChat(goodReply);
      await createEmulatedDecisionBackend(set, { maxOutputTokens: 77 }).decide!(req());
      expect(set.calls[0]!.parameters?.maxTokens).toBe(77);

      const none = fakeChat(goodReply);
      await createEmulatedDecisionBackend(none, { maxOutputTokens: null }).decide!(req());
      expect(none.calls[0]!.parameters).not.toHaveProperty('maxTokens');
    });

    it('keeps the limit on the retry without temperature', async () => {
      const chat = pickyChat();
      await createEmulatedDecisionBackend(chat, { maxOutputTokens: 300 }).decide!(req());
      expect(chat.calls.map((c) => c.parameters?.maxTokens)).toEqual([300, 300]);
    });

    it('names the limit when a cut-off reply cannot be read', async () => {
      const chat = fakeChat('{"answers": {"team": "bill');
      const execute = chat.execute!.bind(chat);
      chat.execute = async (request, signal) => ({
        ...(await execute(request, signal)),
        finishReason: 'length',
      });
      await expect(
        createEmulatedDecisionBackend(chat, { maxOutputTokens: 5 }).decide!(req())
      ).rejects.toThrow(/cut off by the output-token limit.*maxOutputTokens/);
    });

    it('rejects a limit that is not a positive integer', () => {
      for (const bad of [0, -1, 1.5, Number.NaN]) {
        expect(() =>
          createEmulatedDecisionBackend(fakeChat('{}'), { maxOutputTokens: bad })
        ).toThrow(/maxOutputTokens/);
      }
    });
  });

  describe('timeoutMs', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** A chat backend that answers only when released, and rejects when its signal aborts. */
    function slowChat(opts: { ignoreSignal?: boolean } = {}) {
      const chat = fakeChat(goodReply);
      const signals: (AbortSignal | undefined)[] = [];
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const execute = chat.execute!.bind(chat);
      chat.execute = (request, signal) => {
        signals.push(signal);
        return new Promise((resolve, reject) => {
          if (!opts.ignoreSignal) {
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          }
          void released.then(() => resolve(execute(request, signal)));
        });
      };
      return { chat, signals, release };
    }

    it('has no deadline by default: the caller signal is passed straight through', async () => {
      const { chat, signals, release } = slowChat();
      const controller = new AbortController();
      const pending = createEmulatedDecisionBackend(chat).decide!(req(), controller.signal);
      await Promise.resolve();
      expect(signals[0]).toBe(controller.signal);
      release();
      await expect(pending).resolves.toMatchObject({ answers: { team: { value: 'billing' } } });
    });

    it('rejects with PROVIDER_TIMEOUT when the deadline passes, and aborts the call', async () => {
      vi.useFakeTimers();
      const { chat, signals } = slowChat();
      const pending = createEmulatedDecisionBackend(chat, { timeoutMs: 5000 }).decide!(req());
      const outcome = pending.catch((e: unknown) => e);

      await vi.advanceTimersByTimeAsync(4999);
      expect(signals[0]!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      const error = (await outcome) as any;
      expect(error.name).toBe('ProviderError');
      expect(error.code).toBe(ErrorCode.PROVIDER_TIMEOUT);
      expect(error.isRetryable).toBe(true);
      expect(error.message).toMatch(/5000 ms/);
      expect(error.cause.name).toBe('TimeoutError');
      expect(signals[0]!.aborted).toBe(true);
      expect(signals[0]!.reason.name).toBe('TimeoutError');
    });

    it('times out even when the backend ignores its signal', async () => {
      vi.useFakeTimers();
      const { chat } = slowChat({ ignoreSignal: true });
      const outcome = createEmulatedDecisionBackend(chat, { timeoutMs: 100 }).decide!(req()).catch(
        (e: unknown) => e
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(await outcome).toMatchObject({ code: ErrorCode.PROVIDER_TIMEOUT });
    });

    it('a caller abort rejects with the caller reason, not a timeout', async () => {
      vi.useFakeTimers();
      const { chat, signals } = slowChat();
      const controller = new AbortController();
      const outcome = createEmulatedDecisionBackend(chat, { timeoutMs: 5000 }).decide!(
        req(),
        controller.signal
      ).catch((e: unknown) => e);

      await vi.advanceTimersByTimeAsync(1000);
      controller.abort();
      const error = (await outcome) as any;
      expect(error.name).toBe('AbortError');
      expect(error.code).not.toBe(ErrorCode.PROVIDER_TIMEOUT);
      expect(signals[0]!.aborted).toBe(true);

      // The deadline was cancelled with the call: nothing fires later.
      expect(vi.getTimerCount()).toBe(0);
    });

    it('a caller abort with a custom reason rejects with that reason', async () => {
      const { chat } = slowChat({ ignoreSignal: true });
      const controller = new AbortController();
      const outcome = createEmulatedDecisionBackend(chat, { timeoutMs: 60_000 }).decide!(
        req(),
        controller.signal
      ).catch((e: unknown) => e);
      const reason = new Error('user navigated away');
      controller.abort(reason);
      expect(await outcome).toBe(reason);
    });

    it('rejects at once when the caller signal is already aborted', async () => {
      const { chat, signals } = slowChat();
      await expect(
        createEmulatedDecisionBackend(chat, { timeoutMs: 1000 }).decide!(req(), AbortSignal.abort())
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(signals).toHaveLength(0);
    });

    it('answers normally inside the deadline and clears the timer', async () => {
      vi.useFakeTimers();
      const chat = fakeChat(goodReply);
      const res = await createEmulatedDecisionBackend(chat, { timeoutMs: 1000 }).decide!(req());
      expect(res.answers.severity).toEqual({ type: 'score', value: 2 });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('gives the retry without temperature its own deadline', async () => {
      vi.useFakeTimers();
      const chat = pickyChat();
      const res = await createEmulatedDecisionBackend(chat, { timeoutMs: 1000 }).decide!(req());
      expect(chat.calls).toHaveLength(2);
      expect(unsupported(res)).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('releases the timer and the caller listener when the backend throws synchronously', async () => {
      vi.useFakeTimers();
      const chat = fakeChat(goodReply);
      chat.execute = ((request: IRChatRequest) => {
        chat.calls.push(request);
        throw new Error('sync boom');
      }) as never;
      const controller = new AbortController();
      await expect(
        createEmulatedDecisionBackend(chat, { timeoutMs: 5000 }).decide!(req(), controller.signal)
      ).rejects.toThrow('sync boom');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('rejects a deadline that is not a positive number', () => {
      for (const bad of [0, -5, Number.NaN]) {
        expect(() => createEmulatedDecisionBackend(fakeChat('{}'), { timeoutMs: bad })).toThrow(
          /timeoutMs/
        );
      }
    });
  });
});
