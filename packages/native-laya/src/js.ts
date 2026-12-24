/**
 * Laya backend adapter on laya-js
 *
 * A second Laya decision backend, next to the ONNX one in `./index.ts`:
 * this one runs the model through `@johnhenry/laya` (laya-js), which
 * executes on native MLX (Node/Bun on Apple Silicon), WebGPU (browsers, and
 * Node/Bun through Dawn) or a pure-TypeScript CPU reference.
 *
 * It lives on its own subpath, `@johnhenry/aimatey-native-laya/js`, and
 * imports nothing from the ONNX entry: the ONNX entry is Node only, while
 * this one has to stay loadable in a browser bundle.
 *
 * `@johnhenry/laya` is an optional peer dependency. Nothing here imports
 * it statically, and its types are restated structurally below, so this
 * module type-checks and loads without it. There are three ways to supply
 * the runtime:
 *
 * - `{ model }`: `@johnhenry/laya` is loaded with a dynamic `import()` on
 *   first use and `load(model, loadOptions)` builds the agent (Node/Bun).
 * - `{ model, load }`: the caller passes laya-js's `load` (or any loader
 *   with that signature). Use this in a browser bundle: a bundler cannot
 *   follow the non-literal dynamic import above.
 * - `{ predictor }`: an already-built `LayaAgent`, a laya-js `Router`, or
 *   a test double. The caller owns it; `close()` does not dispose it.
 *
 * Mapping (laya-js `Question`/`Answer` are near-identical to the IR's):
 *
 * | IR question | laya-js question |
 * | --- | --- |
 * | `choice`, `criteria: Record<label, description>` | same object |
 * | `score`, `criteria: string[]` | same array |
 * | `noul`, optional `criteria: { true, false }` | same; omitted when absent |
 *
 * | laya-js answer | IR answer |
 * | --- | --- |
 * | `choice` + `probabilities` by label | `value` + `probabilities` |
 * | `score` (expected level index, fractional) + `probabilities` by stringified index | `value` + `probabilities` as an array in level order |
 * | `noul` (probability of "true") | `value` |
 *
 * `confidence` is passed through exactly as laya-js reports it
 * (`1 - H(p)/ln(k)` for choice and score, `max(p, 1 - p)` for noul, each
 * rounded to four places by laya-js). Nothing is clamped or rounded here,
 * and nothing is invented: a predictor that reports no `confidence` gets
 * none on a choice or score answer. `action.act_probability` has no IR
 * equivalent; it stays on `response.raw`.
 *
 * What laya-js cannot do is an error or a warning, never a silent default:
 *
 * - A question laya-js rejects (bad criteria, too many options for the
 *   token budget) or a state it cannot serialize is a `ValidationError`.
 * - An answer that is missing, of the wrong type, or not shaped like the
 *   question asked is a `ProviderError`.
 * - A nested JSON state (read poorly by Laya) gets a `request-advisory`
 *   warning, and a state that fills the token budget (so its end was cut
 *   off) a `token-limit-exceeded` warning (#284). `stateFormat: 'prose'`
 *   and `onOverBudget: 'reject'` opt into rewriting and refusing instead.
 * - Images, and a per-call `model`/`task`/`lang` on a single agent, cannot
 *   be honoured; they produce `capability-unsupported` /
 *   `parameter-unsupported` warnings (the Decision IR's documented
 *   behaviour for a backend without image support). With `routed: true`
 *   and a laya-js `Router`, `model`/`task`/`lang` are passed through.
 *
 * @module
 */

import type {
  BackendAdapter,
  AdapterMetadata,
  IRDecisionRequest,
  IRDecisionResponse,
  IRDecisionAnswer,
  IRDecisionQuestion,
  IRWarning,
} from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode, ProviderError, ValidationError } from '@johnhenry/aimatey-errors';
import { formatState, overBudgetError, type LayaStateOptions } from './state.js';

export { stateToProse, type LayaStateOptions } from './state.js';

// ============================================================================
// laya-js types, restated structurally (see @johnhenry/laya-core's types.ts)
// ============================================================================

/** laya-js's `Question`, restricted to what the Decision IR can produce. */
export type LayaJsQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'score'; instructions: string; criteria: string[] }
  | { type: 'noul'; instructions: string; criteria?: { true: string; false: string } };

/** laya-js's `Answer`: one flat shape, with the fields its `type` uses. */
export interface LayaJsAnswer {
  readonly type: string;
  readonly confidence?: number;
  readonly action?: { readonly act_probability: number };
  readonly choice?: string;
  readonly score?: number;
  readonly legend?: Record<string, unknown>;
  readonly noul?: number;
  readonly probabilities?: Record<string, number>;
}

/** laya-js's `PredictResult`. */
export interface LayaJsPredictResult {
  readonly model: string;
  readonly answers: Record<string, LayaJsAnswer>;
  readonly usage?: { readonly input_tokens: number; readonly output_tokens?: number };
  /** Present when the predictor is a laya-js `Router`. */
  readonly routing?: unknown;
  readonly shortlist?: Record<string, unknown>;
}

/** Per-call routing options of a laya-js `Router`'s `predict()`. */
export interface LayaJsRouteOptions {
  model?: string;
  task?: string;
  lang?: string;
}

/**
 * Anything with laya-js's `predict(state, questions)`: a `LayaAgent`, a
 * `Router` (which also takes {@link LayaJsRouteOptions} as a third
 * argument), or a test double.
 */
export interface LayaJsPredictor {
  predict(
    state: unknown,
    questions: Record<string, LayaJsQuestion>,
    options?: LayaJsRouteOptions
  ): Promise<LayaJsPredictResult>;
  /** `LayaAgent.dispose()`. */
  dispose?(): void;
  /** `Router.unload()`. */
  unload?(): void;
  /**
   * `LayaAgent.prepare(state, questions)`: the token ids each question will
   * be sent as. Used only to notice a state that was cut off by the token
   * budget; a predictor without it (a `Router`) gets a length estimate.
   */
  prepare?(
    state: unknown,
    questions: Record<string, LayaJsQuestion>
  ): { readonly items: readonly { readonly ids: ArrayLike<number> }[] };
  /** `LayaAgent.config`: `max_len` is the token budget (default 512). */
  readonly config?: { readonly max_len?: number };
}

/**
 * Options of laya-js's `load()`. The named fields are the documented ones;
 * anything else is passed through untouched.
 */
export interface LayaJsLoadOptions {
  /** `'auto'` (MLX, then WebGPU, then CPU), a backend name, or a laya-js `Backend` instance. */
  backend?: unknown;
  dtype?: 'f16' | 'f32';
  device?: 'gpu' | 'metal' | 'cpu';
  revision?: string;
  token?: string;
  subfolder?: string;
  offline?: boolean;
  onProgress?: (event: { file: string; loaded: number; total?: number }) => void;
  fetch?: typeof fetch;
  batchSize?: number;
  quantized?: 'device' | 'dequantize';
  [option: string]: unknown;
}

/** laya-js's `load(modelIdOrPath, options)`. */
export type LayaJsLoader = (
  modelIdOrPath: string,
  options?: LayaJsLoadOptions
) => Promise<LayaJsPredictor>;

// ============================================================================
// Configuration
// ============================================================================

interface LayaJsCommonConfig extends LayaStateOptions {
  /**
   * The checkpoint's short name (`english`, `multilingual`,
   * `typed-decisions`), when the caller knows it. Used for
   * `capabilities.decisionModels` and to decide whether a request's
   * `parameters.model` matches what is loaded. Defaults to `model`.
   */
  readonly checkpoint?: string;
}

/** Load a checkpoint with laya-js. */
export interface LayaJsLoadConfig extends LayaJsCommonConfig {
  /** Hugging Face repo, local directory, or base URL of a Laya checkpoint (e.g. `aac6fef/laya-mlx`). */
  readonly model: string;
  /** Options for laya-js's `load()` (`backend`, `dtype`, `offline`, ...). */
  readonly loadOptions?: LayaJsLoadOptions;
  /**
   * laya-js's `load`, passed in by the caller. Required in a browser
   * bundle; when omitted, `@johnhenry/laya` is imported dynamically.
   */
  readonly load?: LayaJsLoader;
  readonly predictor?: undefined;
  readonly routed?: undefined;
}

/** Use an agent or router the caller already built. */
export interface LayaJsPredictorConfig extends LayaJsCommonConfig {
  /** A laya-js `LayaAgent` or `Router`. The caller owns and disposes it. */
  readonly predictor: LayaJsPredictor;
  /**
   * `true` when `predictor` is a laya-js `Router`: `parameters.model` and
   * `parameters.custom.task`/`lang` are then passed to `predict()` as its
   * routing options instead of being reported as unsupported.
   */
  readonly routed?: boolean;
  readonly model?: undefined;
  readonly loadOptions?: undefined;
  readonly load?: undefined;
}

export type LayaJsBackendConfig = LayaJsLoadConfig | LayaJsPredictorConfig;

// ============================================================================
// Lazy load
// ============================================================================

const BACKEND_NAME = 'laya-js-backend';

async function importLayaJs(): Promise<{ load: LayaJsLoader }> {
  try {
    // Non-literal specifier: keeps the optional peer out of the type-check
    // and out of bundlers' static graphs (see ./index.ts's loadLaya()).
    const specifier = '@johnhenry/laya';
    return (await import(specifier)) as { load: LayaJsLoader };
  } catch (error) {
    throw new AdapterError({
      code: ErrorCode.PROVIDER_ERROR,
      message:
        'Failed to load @johnhenry/laya. Install it with: npm install @johnhenry/laya ' +
        '(plus @johnhenry/backend-mlx or @johnhenry/backend-webgpu for a GPU backend), ' +
        "or pass laya-js's `load` as the `load` option.\n" +
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      provenance: { backend: BACKEND_NAME },
      cause: error instanceof Error ? error : undefined,
    });
  }
}

// ============================================================================
// Adapter
// ============================================================================

export class LayaJsBackendAdapter implements BackendAdapter {
  readonly metadata: AdapterMetadata;
  private readonly config: LayaJsBackendConfig;
  private predictor?: LayaJsPredictor;
  private loading?: Promise<LayaJsPredictor>;

  constructor(config: LayaJsBackendConfig) {
    const hasModel = typeof config?.model === 'string' && config.model.length > 0;
    if (!config || (!hasModel && !config.predictor)) {
      throw new AdapterError({
        code: ErrorCode.INVALID_PARAMETERS,
        message:
          'LayaJsBackendAdapter needs either `model` (a Laya checkpoint: Hugging Face repo, ' +
          'local directory or URL) or `predictor` (a laya-js LayaAgent or Router).',
        provenance: { backend: BACKEND_NAME },
      });
    }
    this.config = config;
    this.predictor = config.predictor;

    const loaded = config.checkpoint ?? config.model;
    this.metadata = {
      name: BACKEND_NAME,
      version: '1.0.0',
      provider: 'ConvAI (Laya)',
      capabilities: {
        decisions: true,
        // A Router serves all three checkpoints; a single agent serves the
        // one it loaded, and only when the caller told us what that is.
        ...(config.routed
          ? { decisionModels: ['english', 'multilingual', 'typed-decisions'] }
          : loaded !== undefined && { decisionModels: [loaded] }),
        decisionTypes: ['choice', 'score', 'noul'],
        decisionImages: false,
        // Same model family as the ONNX backend, so the same guidance:
        // weak past ~20 options, 512 tokens on the English checkpoint.
        decisionLimits: {
          maxChoiceOptions: 20,
          maxScoreLevels: 10,
          maxStateTokens: 512,
          maxImages: 0,
          // One agent on one device: concurrent decide() calls only queue.
          maxConcurrency: 1,
        },
        streaming: false,
        multiModal: false,
        tools: false,
        systemMessageStrategy: 'not-supported',
        supportsMultipleSystemMessages: false,
      },
      config: {},
    };
  }

  /**
   * Build the agent. Idempotent and concurrency-safe (concurrent callers
   * share one in-flight load); a failed load is not cached, so the next
   * call retries. A no-op when a `predictor` was supplied.
   */
  async initialize(): Promise<void> {
    if (this.predictor) {
      return;
    }
    this.loading ??= this.load();
    try {
      this.predictor = await this.loading;
    } catch (error) {
      this.loading = undefined;
      throw error;
    }
  }

  private async load(): Promise<LayaJsPredictor> {
    const { model, loadOptions } = this.config;
    const load = this.config.load ?? (await importLayaJs()).load;
    try {
      // `model` is set: the constructor rejects a config with neither.
      return await load(model as string, loadOptions);
    } catch (error) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `${BACKEND_NAME} failed to load '${model}': ${messageOf(error)}`,
        isRetryable: false,
        provenance: { backend: BACKEND_NAME },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Answer a typed-decision request by running Laya in-process.
   *
   * A forward pass cannot be cancelled, so `signal` is checked before the
   * load, before `predict()`, and once the result arrives; an abort
   * rejects with the signal's own reason.
   */
  async decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    signal?.throwIfAborted();
    await this.initialize();
    signal?.throwIfAborted();

    const questions = toLayaJsQuestions(request.questions);
    const { routeOptions, warnings } = this.routeOptionsAndWarnings(request);
    const { state, warnings: formatWarnings } = formatState(
      request.state,
      this.config.stateFormat,
      BACKEND_NAME
    );
    warnings.push(...formatWarnings);
    const checked = stateWarnings(state, questions, this.predictor as LayaJsPredictor);
    if (this.config.onOverBudget === 'reject') {
      const over = checked.some((w) => w.category === 'token-limit-exceeded');
      if (over && !this.mayFitRoutedCheckpoint(state, request.parameters?.model)) {
        const budget = this.predictor?.config?.max_len ?? DEFAULT_TOKEN_BUDGET;
        throw overBudgetError('the request is', budget, BACKEND_NAME);
      }
    }
    warnings.push(...checked);

    let result: LayaJsPredictResult;
    try {
      const predictor = this.predictor as LayaJsPredictor;
      result = routeOptions
        ? await predictor.predict(state, questions, routeOptions)
        : await predictor.predict(state, questions);
    } catch (error) {
      signal?.throwIfAborted();
      throw toTypedError(error);
    }
    signal?.throwIfAborted();

    // Built from the request's questions, not the response's answers, so an
    // unanswered question is an error rather than a silent gap.
    const answers: Record<string, IRDecisionAnswer> = {};
    for (const [name, question] of Object.entries(request.questions)) {
      const raw = result?.answers?.[name];
      if (!raw) {
        throw malformed(`laya-js returned no answer for question '${name}'`);
      }
      answers[name] = layaJsAnswerToIR(raw, question, name);
    }

    return {
      provider: 'laya',
      answers,
      model: result.model,
      ...(result.usage && {
        usage: {
          inputTokens: result.usage.input_tokens,
          ...(result.usage.output_tokens !== undefined && {
            outputTokens: result.usage.output_tokens,
          }),
        },
      }),
      metadata: {
        ...request.metadata,
        provenance: {
          ...request.metadata.provenance,
          backend: BACKEND_NAME,
          locality: 'in-process',
        },
        ...(warnings.length > 0 && {
          warnings: [...(request.metadata.warnings ?? []), ...warnings],
        }),
      },
      raw: result as unknown as Record<string, unknown>,
    };
  }

  /**
   * A laya-js `Router` takes `model`/`task`/`lang` per call; a single
   * `LayaAgent` takes nothing. Pass them where they can be honoured and
   * report them where they cannot.
   */
  private routeOptionsAndWarnings(request: IRDecisionRequest): {
    routeOptions?: LayaJsRouteOptions;
    warnings: IRWarning[];
  } {
    const warnings: IRWarning[] = [];
    const model = request.parameters?.model;
    const custom = request.parameters?.custom ?? {};

    if (request.images?.length) {
      warnings.push({
        category: 'capability-unsupported',
        severity: 'warning',
        message: `Laya takes no images; ${request.images.length} image(s) were ignored.`,
        field: 'images',
        source: BACKEND_NAME,
      });
    }

    if (this.config.routed) {
      const routeOptions: LayaJsRouteOptions = {};
      if (model !== undefined) {
        routeOptions.model = model;
      }
      for (const hint of ['task', 'lang'] as const) {
        const value = custom[hint];
        if (typeof value === 'string') {
          routeOptions[hint] = value;
        } else if (value !== undefined) {
          throw new ValidationError({
            code: ErrorCode.INVALID_PARAMETERS,
            message: `parameters.custom.${hint} must be a string for a laya-js Router`,
            validationDetails: [
              { field: `parameters.custom.${hint}`, value, reason: 'not a string' },
            ],
            provenance: { backend: BACKEND_NAME },
          });
        }
      }
      return {
        ...(Object.keys(routeOptions).length > 0 && { routeOptions }),
        warnings,
      };
    }

    const loaded = this.config.checkpoint ?? this.config.model;
    if (model !== undefined && model !== loaded && model !== this.config.model) {
      warnings.push({
        category: 'parameter-unsupported',
        severity: 'warning',
        message:
          `This laya-js agent serves one checkpoint (${loaded ?? 'supplied by the caller'}); ` +
          `parameters.model '${model}' was ignored. Use a laya-js Router with \`routed: true\` to choose per request.`,
        field: 'parameters.model',
        originalValue: model,
        source: BACKEND_NAME,
      });
    }
    for (const hint of ['task', 'lang'] as const) {
      const value = custom[hint];
      if (value !== undefined) {
        warnings.push({
          category: 'parameter-unsupported',
          severity: 'warning',
          message:
            `A laya-js agent's predict() has no per-call '${hint}' routing hint; ${JSON.stringify(value)} was ignored. ` +
            'Use a laya-js Router with `routed: true`.',
          field: `parameters.custom.${hint}`,
          originalValue: value,
          source: BACKEND_NAME,
        });
      }
    }
    return { warnings };
  }

  /**
   * A `Router` picks the checkpoint per call and cannot say which, and the
   * multilingual one has twice the default budget. Unless the request names
   * a 512-token checkpoint, a state that would fit the larger budget is not
   * refused; it keeps its warning.
   */
  private mayFitRoutedCheckpoint(state: unknown, model: string | undefined): boolean {
    return (
      this.config.routed === true &&
      (model === undefined || model === 'multilingual') &&
      (serializedState(state)?.length ?? 0) / 4 <= MULTILINGUAL_TOKEN_BUDGET
    );
  }

  /** Always 0: local inference has no per-call billing. */
  estimateDecisionCost(_request: IRDecisionRequest): Promise<number | null> {
    return Promise.resolve(0);
  }

  /**
   * Dispose the agent this adapter loaded. A `predictor` passed in by the
   * caller is left alone: the caller owns it.
   */
  async close(): Promise<void> {
    if (this.config.predictor) {
      return;
    }
    // A load still in flight would otherwise finish after this and leave an
    // agent nobody disposes.
    if (this.loading) {
      await this.loading.catch(() => undefined);
    }
    this.predictor?.dispose?.();
    this.predictor = undefined;
    this.loading = undefined;
  }

  /** A real load is the only meaningful check for a local model. */
  async healthCheck(): Promise<boolean> {
    try {
      await this.initialize();
      return true;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// State warnings
// ============================================================================

/** Token budget of laya-js's English checkpoint (`max_len`), the default. */
const DEFAULT_TOKEN_BUDGET = 512;

/** Token budget of the multilingual checkpoint, the largest one. */
const MULTILINGUAL_TOKEN_BUDGET = 1024;

/** True when `value` is an object or array that holds another object or array. */
function isNested(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).some((child) => typeof child === 'object' && child !== null)
  );
}

/**
 * Two things laya-js does with a state without telling anyone (#284):
 *
 * - A non-string state is sent as `json.dumps(state)`. The model reads
 *   nested JSON poorly: in the spike it answered a flat 0.50 to every
 *   `noul` and mid-scale to every `score`, where the same content as prose
 *   gave real answers. Nothing is rewritten here (`stateFormat:
 *   'prose'` does it before this check); the caller is told.
 * - The question, its options and the state share one token budget
 *   (`max_len`, 512 by default) and the end of the state is cut off when
 *   it is exceeded. A `LayaAgent` can say what it will send, so a sequence
 *   that fills the budget is reported; a predictor that cannot (a
 *   `Router`) gets a rough length estimate instead.
 */
function stateWarnings(
  state: unknown,
  questions: Record<string, LayaJsQuestion>,
  predictor: LayaJsPredictor
): IRWarning[] {
  const warnings: IRWarning[] = [];

  if (isNested(state)) {
    warnings.push({
      category: 'request-advisory',
      severity: 'warning',
      message:
        'The state is nested JSON. laya-js sends it as JSON text, which Laya reads poorly: answers ' +
        'can collapse to the middle of the scale. Pass flat text or a flat object of short values.',
      field: 'state',
      source: BACKEND_NAME,
    });
  }

  const budget = predictor.config?.max_len ?? DEFAULT_TOKEN_BUDGET;
  let truncated = false;
  let estimated = false;
  if (typeof predictor.prepare === 'function') {
    try {
      const { items } = predictor.prepare(state, questions);
      truncated = items.some((item) => item.ids.length >= budget);
    } catch {
      // predict() reports whatever prepare() rejects, with a typed error
    }
  } else {
    const text = serializedState(state);
    estimated = true;
    // English text runs about 4 characters a token and JSON fewer, so this
    // under-counts and only fires when the state alone is clearly too long.
    truncated = text !== undefined && text.length / 4 > budget;
  }
  if (truncated) {
    warnings.push({
      category: 'token-limit-exceeded',
      severity: 'warning',
      message:
        (estimated
          ? `The state looks longer than the ${budget}-token budget laya-js shares between the question, its options and the state. `
          : `A question and its state fill laya-js's ${budget}-token budget. `) +
        'The end of the state was probably cut off and the answer does not reflect it. ' +
        'Shorten the state or the options.',
      field: 'state',
      source: BACKEND_NAME,
    });
  }
  return warnings;
}

function serializedState(state: unknown): string | undefined {
  if (typeof state === 'string') {
    return state;
  }
  try {
    return JSON.stringify(state);
  } catch {
    return undefined;
  }
}

// ============================================================================
// Request mapping
// ============================================================================

/**
 * IR questions to laya-js questions. The shapes already agree; this copies
 * them into mutable objects (laya-js's types are not `readonly`) and leaves
 * out a `noul` question's `criteria` when the request has none.
 */
export function toLayaJsQuestions(
  questions: Record<string, IRDecisionQuestion>
): Record<string, LayaJsQuestion> {
  const out: Record<string, LayaJsQuestion> = {};
  for (const [name, question] of Object.entries(questions)) {
    switch (question.type) {
      case 'choice':
        out[name] = {
          type: 'choice',
          instructions: question.instructions,
          criteria: { ...question.criteria },
        };
        break;
      case 'score':
        out[name] = {
          type: 'score',
          instructions: question.instructions,
          criteria: [...question.criteria],
        };
        break;
      case 'noul':
        out[name] = {
          type: 'noul',
          instructions: question.instructions,
          ...(question.criteria && {
            criteria: { true: question.criteria.true, false: question.criteria.false },
          }),
        };
        break;
      default:
        throw new ValidationError({
          code: ErrorCode.INVALID_REQUEST,
          message: `Question '${name}' has type ${JSON.stringify((question as { type?: unknown }).type)}; laya-js answers choice, score and noul.`,
          validationDetails: [
            {
              field: `questions.${name}.type`,
              value: (question as { type?: unknown }).type,
              reason: 'unsupported question type',
            },
          ],
          provenance: { backend: BACKEND_NAME },
        });
    }
  }
  return out;
}

// ============================================================================
// Response mapping
// ============================================================================

/**
 * One laya-js answer to an IR answer, checked against the question that
 * was asked. Throws a `ProviderError` when the answer is not shaped like
 * that question; never fills a gap with a default.
 */
export function layaJsAnswerToIR(
  raw: LayaJsAnswer,
  question: IRDecisionQuestion,
  name = 'question'
): IRDecisionAnswer {
  if (raw.type !== question.type) {
    throw malformed(
      `laya-js answered '${name}' as ${JSON.stringify(raw.type)}, but it is a ${question.type} question`
    );
  }
  const confidence = optionalProbability(raw.confidence, name, 'confidence');

  switch (question.type) {
    case 'choice': {
      if (typeof raw.choice !== 'string' || !Object.hasOwn(question.criteria, raw.choice)) {
        throw malformed(
          `laya-js chose ${JSON.stringify(raw.choice)} for '${name}', which is not one of its options`
        );
      }
      const probabilities =
        raw.probabilities &&
        Object.fromEntries(
          Object.entries(raw.probabilities).map(([label, p]) => [
            label,
            probability(p, name, `probabilities.${label}`),
          ])
        );
      return {
        type: 'choice',
        value: raw.choice,
        ...(probabilities && { probabilities }),
        ...(confidence !== undefined && { confidence }),
      };
    }
    case 'score': {
      const levels = question.criteria.length;
      if (
        typeof raw.score !== 'number' ||
        !Number.isFinite(raw.score) ||
        raw.score < 0 ||
        raw.score > Math.max(0, levels - 1)
      ) {
        throw malformed(
          `laya-js scored '${name}' as ${JSON.stringify(raw.score)}, outside its ${levels} level(s)`
        );
      }
      // laya-js keys `probabilities` by stringified level index; the IR
      // wants an array in the order of the question's `criteria`.
      let probabilities: number[] | undefined;
      if (raw.probabilities) {
        const keys = Object.keys(raw.probabilities);
        if (keys.length !== levels) {
          throw malformed(
            `laya-js returned ${keys.length} probabilities for '${name}', which has ${levels} level(s)`
          );
        }
        probabilities = [];
        for (let i = 0; i < levels; i++) {
          probabilities.push(probability(raw.probabilities[String(i)], name, `probabilities.${i}`));
        }
      }
      return {
        type: 'score',
        value: raw.score,
        ...(probabilities && { probabilities }),
        ...(confidence !== undefined && { confidence }),
      };
    }
    case 'noul': {
      const value = probability(raw.noul, name, 'noul');
      return {
        type: 'noul',
        value,
        // laya-js reports max(p, 1 - p) itself. The same derivation is
        // used only for a predictor that leaves it out.
        confidence: confidence ?? Math.max(value, 1 - value),
      };
    }
  }
}

function probability(value: unknown, name: string, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw malformed(
      `laya-js returned ${field} = ${JSON.stringify(value)} for '${name}'; expected a number in [0, 1]`
    );
  }
  return value;
}

function optionalProbability(value: unknown, name: string, field: string): number | undefined {
  return value === undefined ? undefined : probability(value, name, field);
}

// ============================================================================
// Errors
// ============================================================================

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function malformed(message: string): ProviderError {
  return new ProviderError({
    code: ErrorCode.PROVIDER_ERROR,
    message,
    isRetryable: false,
    provenance: { backend: BACKEND_NAME },
  });
}

/**
 * Messages laya-js (`@johnhenry/laya-core` `prepare`/`toInternal`,
 * `@johnhenry/pyjson`) throws for input it will not accept. These are the
 * caller's to fix, so they surface as validation errors.
 */
const INPUT_ERROR =
  /too many options for the token budget|criteria must be|labels must be|Unknown question type|missing instructions|must be a dictionary|not JSON serializable|Circular reference|Out of range float/i;

function toTypedError(error: unknown): AdapterError {
  if (error instanceof AdapterError) {
    return error;
  }
  const message = messageOf(error);
  if (INPUT_ERROR.test(message)) {
    return new ValidationError({
      code: ErrorCode.INVALID_REQUEST,
      message: `laya-js rejected the request: ${message}`,
      validationDetails: [
        {
          field: /JSON|Circular|float/i.test(message) ? 'state' : 'questions',
          value: undefined,
          reason: message,
        },
      ],
      provenance: { backend: BACKEND_NAME },
    });
  }
  // Local and deterministic: running the same request again fails the same way.
  return new ProviderError({
    code: ErrorCode.PROVIDER_ERROR,
    message: `${BACKEND_NAME} execution failed: ${message}`,
    isRetryable: false,
    provenance: { backend: BACKEND_NAME },
    cause: error instanceof Error ? error : undefined,
  });
}
