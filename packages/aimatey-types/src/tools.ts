/**
 * Tool Execution Types
 *
 * Types for the agentic tool-execution loop (`bridge.runTools()`) and
 * tool-calling helpers.
 *
 * @module
 */

import type {
  FinishReason,
  IRChatRequest,
  IRChatResponse,
  IRMessage,
  IRParameters,
  IRTool,
  IRUsage,
  JSONSchema,
} from './ir.js';
import type { IRDecisionResponse } from './decisions.js';

/**
 * Context passed to a tool's execute function.
 */
export interface ToolExecutionContext {
  /** The provider-assigned id of this tool call. */
  readonly toolCallId: string;

  /** Conversation messages up to (and including) the assistant's tool call. */
  readonly messages: readonly IRMessage[];

  /** Abort signal from the runTools invocation. */
  readonly signal?: AbortSignal;
}

/**
 * A tool the model may call, with its executable implementation.
 *
 * Passed to `runTools` as a record keyed by tool name (which prevents
 * duplicate names); converted to the IR `tools` array internally.
 */
export interface ToolDefinition extends Omit<IRTool, 'name'> {
  /**
   * JSON Schema of the value `execute` returns, when known (MCP tools may
   * declare one). Protocols that show the model a typed API, such as the
   * `code` protocol, use it to type results; absent means `unknown`.
   */
  readonly outputSchema?: JSONSchema;

  /**
   * Execute the tool. The return value is JSON-stringified (unless already
   * a string) and fed back to the model as a tool result. Thrown errors
   * become `isError: true` tool results rather than aborting the loop.
   */
  readonly execute: (input: Record<string, unknown>, context: ToolExecutionContext) => unknown; // sync or Promise; the loop awaits either
}

/**
 * A tool call about to be executed, as seen by a {@link ToolCallGate}.
 */
export interface ToolCallGateCall {
  /** Tool name. */
  readonly name: string;

  /** Arguments the model supplied (already schema-validated when `validateArguments` is on). */
  readonly input: Record<string, unknown>;

  /** 1-based loop iteration the call was made in. */
  readonly iteration: number;

  /** The provider-assigned id of this tool call. */
  readonly toolCallId: string;

  /** Conversation so far, ending with the assistant message that made the call. */
  readonly history: readonly IRMessage[];

  /**
   * Abort signal of the `runTools` invocation, when one was passed. A gate
   * that does I/O (a decision model, a policy service) should forward it so
   * cancelling the run also cancels the gate's own request.
   */
  readonly signal?: AbortSignal;
}

/**
 * A gate's verdict on one tool call.
 *
 * - `allow`: run the tool.
 * - `deny`: do not run it; `"Tool call denied: <reason>"` goes back to the
 *   model as an error tool result so the loop can continue.
 * - `review`: not clear enough to decide. By default behaves like `deny`
 *   with a distinct message; `onReview` can turn it into a human-in-the-loop
 *   approval.
 *
 * `response` carries the decision-model response that produced the verdict
 * (set by `createDecisionGate`), for auditing.
 */
export type GateDecision =
  | { readonly action: 'allow'; readonly response?: IRDecisionResponse }
  | { readonly action: 'deny'; readonly reason?: string; readonly response?: IRDecisionResponse }
  | { readonly action: 'review'; readonly reason?: string; readonly response?: IRDecisionResponse };

/**
 * Decides whether a tool call may run. Fail-closed: a gate that throws
 * denies the call.
 */
export type ToolCallGate = (call: ToolCallGateCall) => Promise<GateDecision> | GateDecision;

/**
 * Passed to `onReview` when a gate answers `review`.
 */
export interface ToolReviewEvent extends ToolCallGateCall {
  readonly reason?: string;
  /** The gate's full verdict, including any audit `response`. */
  readonly decision: Extract<GateDecision, { action: 'review' }>;
}

/**
 * A tool call the gate stopped (denied, or sent to review and not approved).
 */
export interface RunToolsDenial {
  readonly iteration: number;
  readonly toolCallId: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly action: 'deny' | 'review';
  readonly reason?: string;
  /** Decision-model response behind the verdict, when the gate attached one. */
  readonly response?: IRDecisionResponse;
}

/**
 * How a tool loop ended. The one field to check before trusting
 * `RunToolsResult.text`:
 *
 * - `'completed'`: the model gave a final answer.
 * - `'stop-when'`: a `stopWhen` condition returned true.
 * - `'max-iterations'`: `maxIterations` model round-trips were used up
 *   without a final answer (only with `onMaxIterations: 'return'`).
 * - `'max-denials'`: `maxDenials` gated calls were stopped.
 * - `'aborted'`: the abort signal fired (only with `onAbort: 'return'`).
 *
 * `text` is empty for every status except `'completed'`.
 */
export type RunToolsStatus =
  | 'completed'
  | 'stop-when'
  | 'max-iterations'
  | 'max-denials'
  | 'aborted';

/** One tool call made during a run, with the iteration it was made in. */
export interface RunToolsCallRecord {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  /** 1-based iteration the call was made in. */
  readonly iteration: number;
}

/**
 * The state of a run after an iteration, as seen by a
 * {@link RunToolsStopCondition}.
 */
export interface RunToolsState {
  /** 1-based number of the iteration that just finished. */
  readonly iteration: number;

  /** The step that just finished (same object `onStepFinish` received). */
  readonly step: RunToolsStep;

  /** Every step so far, including `step`. */
  readonly steps: readonly RunToolsStep[];

  /** Conversation so far, including this iteration's reply and tool results. */
  readonly messages: readonly IRMessage[];

  /** Every tool call made so far, across all steps, in order. */
  readonly toolCalls: readonly RunToolsCallRecord[];

  /** Usage summed over the iterations so far. */
  readonly totalUsage: IRUsage;

  /** Every call the gate stopped so far. */
  readonly denials: readonly RunToolsDenial[];
}

/**
 * Decides whether the loop should stop after an iteration. Return (or
 * resolve to) `true` to stop. A condition that throws rejects the run.
 */
export type RunToolsStopCondition = (state: RunToolsState) => boolean | Promise<boolean>;

/**
 * Options for `bridge.runTools()`.
 */
export interface RunToolsOptions {
  /** Conversation messages (alternative to `prompt`). */
  readonly messages?: readonly IRMessage[];

  /** Convenience: a single user prompt. */
  readonly prompt?: string;

  /** Tools keyed by name. */
  readonly tools: Readonly<Record<string, ToolDefinition>>;

  /** Model id. */
  readonly model?: string;

  /** Tool-choice constraint for the FIRST iteration. */
  readonly toolChoice?: IRChatRequest['toolChoice'];

  /**
   * Maximum model round-trips. When they are used up without a final answer
   * the run ends as `onMaxIterations` says (by default it throws). @default 10
   */
  readonly maxIterations?: number;

  /**
   * What happens when `maxIterations` is used up without a final answer.
   *
   * - `'throw'` (default): reject with `MAX_TOOL_ITERATIONS_EXCEEDED`; the
   *   conversation and steps so far are lost.
   * - `'return'`: resolve with `status: 'max-iterations'` and everything
   *   accumulated (`messages`, `steps`, `totalUsage`, `denials`), so the
   *   caller can inspect or resume the run.
   *
   * With `maxIterations` below 1 no model call is made, so there is nothing
   * to return and the error is thrown either way.
   *
   * @default 'throw'
   */
  readonly onMaxIterations?: 'return' | 'throw';

  /**
   * Stop the loop early. Evaluated after each iteration that ran tools
   * (after `onStepFinish`), with the run so far; when a condition returns
   * true the loop resolves with `status: 'stop-when'`. With an array, the
   * conditions are checked in order and the first true one stops the loop.
   * Not evaluated after the final answer: the loop is ending anyway.
   */
  readonly stopWhen?: RunToolsStopCondition | readonly RunToolsStopCondition[];

  /** Run multiple tool calls from one response concurrently. @default true */
  readonly parallelToolCalls?: boolean;

  /**
   * Validate arguments against each tool's JSON schema before executing;
   * invalid arguments are fed back to the model as error tool results.
   * @default true
   */
  readonly validateArguments?: boolean;

  /**
   * Decide whether each tool call may run (see {@link ToolCallGate}).
   * Consulted after the tool is found and its arguments validate, so unknown
   * tools and invalid arguments never reach it. With no gate, every call runs.
   */
  readonly gate?: ToolCallGate;

  /**
   * Called when the gate answers `review`. May return a verdict to settle it
   * (`allow` runs the tool, anything else denies); returning nothing leaves
   * the default: the call is not run and the model is told it needs review.
   */
  readonly onReview?: (
    event: ToolReviewEvent
  ) => GateDecision | void | Promise<GateDecision | void>;

  /**
   * End the loop after this many gated calls were stopped (denied, or
   * reviewed and not approved), with `status: 'max-denials'` on the result
   * instead of an error. Unlimited when omitted.
   */
  readonly maxDenials?: number;

  /** Called after each iteration completes. */
  readonly onStepFinish?: (step: RunToolsStep) => void | Promise<void>;

  /** Abort signal. Forwarded to the backend, the gate, tools and protocols. */
  readonly signal?: AbortSignal;

  /**
   * What happens when `signal` aborts.
   *
   * - `'throw'` (default): the run rejects with the abort error.
   * - `'return'`: resolve with `status: 'aborted'` and what the completed
   *   iterations accumulated. If the abort lands before the first iteration
   *   completes there is nothing to return, and the run rejects as with
   *   `'throw'`.
   *
   * @default 'throw'
   */
  readonly onAbort?: 'throw' | 'return';

  /**
   * Time source for `metadata.timestamp` on the requests the loop builds
   * (milliseconds since the epoch). Inject a fixed clock to make runs
   * reproducible in tests. @default Date.now
   */
  readonly clock?: () => number;

  /**
   * Id source for `metadata.requestId` on the requests the loop builds;
   * called once per iteration. Inject a counter to make runs reproducible
   * in tests. @default crypto.randomUUID
   */
  readonly generateId?: () => string;

  /** Additional request parameters (temperature, maxTokens, ...). */
  readonly parameters?: IRParameters;

  /**
   * How the model is asked to act and how its reply is read.
   *
   * - `'native'` (default): provider-native tool calling.
   * - `'text'`, `'code'`, `'auto'`: provided by `@johnhenry/aimatey-tool-protocols`
   *   (pass the protocol object, or register it with `registerToolProtocol`).
   * - A {@link ToolProtocol} object: a custom protocol.
   *
   * Every protocol runs tool calls through the same unknown-tool check,
   * argument validation, `gate` and `execute` path.
   */
  readonly protocol?: string | ToolProtocol;
}

/** A tool call a protocol extracted from a model reply. */
export interface ToolProtocolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
}

/** One tool result produced for a {@link ToolProtocolCall}. */
export interface ToolProtocolResult {
  readonly toolCallId: string;
  readonly result: unknown;
  readonly isError?: boolean;
}

/**
 * What the loop hands a protocol each iteration.
 */
export interface ToolProtocolContext {
  /** 1-based iteration number. */
  readonly iteration: number;

  /** The tools passed to `runTools`. */
  readonly tools: Readonly<Record<string, ToolDefinition>>;

  /** Conversation so far (before this iteration's reply). */
  readonly messages: readonly IRMessage[];

  /** Whether concurrent execution of several calls is allowed. */
  readonly parallelToolCalls: boolean;

  readonly signal?: AbortSignal;

  /**
   * Whether the backend advertises native tool calling
   * (`capabilities.tools`). `undefined` when unknown.
   */
  readonly supportsNativeTools?: boolean;

  /**
   * Run one call through the unknown-tool check, argument validation, the
   * gate and `execute`. Never throws for a stopped or failed call: that
   * comes back as a result with `isError: true`. A protocol MUST route every
   * tool call through this function so the gate cannot be bypassed.
   */
  readonly invoke: (call: ToolProtocolCall) => Promise<ToolProtocolResult>;
}

/**
 * What a protocol decided after reading a model reply.
 */
export type ToolProtocolOutcome =
  | {
      /** The model answered; the loop ends. `text` overrides the reply text. */
      readonly kind: 'final';
      readonly text?: string;
      /**
       * Tool calls made while producing the final answer (for example by a
       * code snippet that calls tools and then `final()`), so they show up
       * in the last step's `toolCalls`. Omit when none ran.
       */
      readonly calls?: readonly ToolProtocolCall[];
      /** Results of `calls`, for the last step's `toolResults`. */
      readonly results?: readonly ToolProtocolResult[];
    }
  | {
      /** Tools ran; feed `messages` back and ask the model again. */
      readonly kind: 'continue';
      readonly calls: readonly ToolProtocolCall[];
      readonly results: readonly ToolProtocolResult[];
      /** Messages to append to the conversation (assistant reply, results). */
      readonly messages: readonly IRMessage[];
    };

/**
 * A way of asking a model to act and reading its reply. Owns the request
 * shape and the reply parsing; the loop owns validation, gating, limits
 * and step reporting.
 */
export interface ToolProtocol {
  readonly name: string;

  /** Rewrite the outgoing request (tool descriptions, system prompt, ...). */
  prepare(request: IRChatRequest, context: ToolProtocolContext): IRChatRequest;

  /** Read the reply, run any tool calls through `context.invoke`. */
  interpret(response: IRChatResponse, context: ToolProtocolContext): Promise<ToolProtocolOutcome>;
}

/**
 * One iteration of the tool loop.
 */
export interface RunToolsStep {
  /** 1-based iteration number. */
  readonly iteration: number;

  /** The model response for this iteration. */
  readonly response: IRChatResponse;

  /**
   * Tool calls the model requested. Usually empty on the final iteration;
   * not when the protocol ran tools while producing the final answer.
   */
  readonly toolCalls: readonly { id: string; name: string; input: Record<string, unknown> }[];

  /** Results fed back to the model. */
  readonly toolResults: readonly { toolCallId: string; result: unknown; isError?: boolean }[];

  /** Name of the protocol that produced this step. */
  readonly protocol?: string;
}

/**
 * Result of a tool loop. Check `status` to see how it ended.
 */
export interface RunToolsResult {
  /** Final assistant text; empty unless `status` is `'completed'`. */
  readonly text: string;

  /** The last model response received. */
  readonly response: IRChatResponse;

  /** Full conversation including tool calls and results. */
  readonly messages: readonly IRMessage[];

  /** Every iteration's step record. */
  readonly steps: readonly RunToolsStep[];

  /** Finish reason of the final response. */
  readonly finishReason: FinishReason;

  /** Summed usage across iterations (when providers report it). */
  readonly totalUsage: IRUsage;

  /** How the loop ended; see {@link RunToolsStatus}. `text` is empty unless this is `'completed'`. */
  readonly status: RunToolsStatus;

  /** Every call the gate stopped, in order. Empty when no gate is set. */
  readonly denials: readonly RunToolsDenial[];
}
