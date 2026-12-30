/**
 * AWS Bedrock Backend Adapter
 *
 * Adapts Universal IR to AWS Bedrock Converse API.
 * AWS Bedrock provides unified access to multiple foundation models with AWS SigV4 authentication.
 *
 * @module
 */

import type {
  BackendAdapter,
  BackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
  IRTool,
  IRUsage,
  IRWarning,
  FinishReason,
  MessageContent,
  StreamDoneChunk,
  TextContent,
  ToolResultContent,
  ToolUseContent,
} from '@johnhenry/aimatey-types';
import { ProviderError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import {
  anthropicCacheControl,
  type AnthropicCacheControl,
  type AnthropicThinkingBlock,
  contentToNote,
  createWarning,
  droppedFieldWarning,
  isAnthropicThinking,
  type MediaContent,
  nativeFields,
  normalizeSystemMessages,
  parseToolArguments,
  restoreAnthropicThinking,
  takeAnthropicThinking,
  toolResultText,
  withAnthropicCacheControl,
} from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  inlineImageType,
  withMediaWarning,
  type SentMedia,
  buildOpenAICompatResponseMessage,
  buildStreamDoneMessage,
  buildStructuredOutputFallbackMessages,
  invalidToolArgumentsFailure,
  hasToolBlocks,
  toolBlocksToText,
  ToolCallAssembler,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  failedFinishFailure,
  isFailedFinishReason,
  readWithin,
  STREAM_DONE_DRAIN_MS,
  STREAM_FINISH_GRACE_MS,
  streamedErrorDetails,
  streamedErrorText,
  caughtErrorChunk,
  streamFailureChunk,
  streamInterruptedFailure,
  unreadableFrameFailure,
  isIdleLine,
  requestError,
} from '../shared.js';
import { CorruptEventStreamError, EventStreamDecoder } from '../event-stream.js';
import { httpError, redactorOf, safeFetch, safeURL, type Redactor } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';
import { estimateListedCost } from '../pricing.js';
import { cacheMarkWarnings, cacheUsageToIR, countRequestMarks } from '../anthropic-cache.js';
import { createAnthropicConverter } from '../anthropic-converter.js';
import { messageOfBlocks } from '../anthropic-message.js';
import { countThinking, droppedThinkingWarning, recordPrefix } from '../anthropic-prefix.js';
import { type AnthropicRequest, convertSystem, resolveClaudeSampling } from './anthropic.js';

// ============================================================================
// AWS Bedrock API Types (Converse API)
// ============================================================================

export type BedrockMessageContent =
  | { text: string }
  | BedrockImageContent
  | BedrockCachePoint
  | BedrockToolUseContent
  | BedrockReasoningContent
  | {
      toolResult: {
        toolUseId: string;
        content: Array<{ text: string } | BedrockImageContent>;
        /** Only sent for errors: not every model takes it. */
        status?: 'error';
      };
    };

/** The prompt is cached up to here. */
export interface BedrockCachePoint {
  /** Without `ttl`, for 5 minutes. */
  cachePoint: { type: 'default'; ttl?: '1h' };
}

export interface BedrockImageContent {
  image: { format: 'png' | 'jpeg' | 'gif' | 'webp'; source: { bytes: string } };
}

/**
 * What the model thought. Claude's has a signature, and has to go back unchanged.
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ReasoningContentBlock.html
 */
export interface BedrockReasoningContent {
  reasoningContent:
    | { reasoningText: { text: string; signature?: string } }
    /** In base64. */
    | { redactedContent: string };
}

export interface BedrockToolUseContent {
  toolUse: { toolUseId: string; name: string; input: Record<string, unknown> };
}

export interface BedrockToolConfig {
  tools: Array<
    | {
        toolSpec: {
          name: string;
          description?: string;
          inputSchema: { json: Record<string, unknown> };
        };
      }
    | BedrockCachePoint
  >;
  /** Not every model takes `any` and `tool`. */
  toolChoice?: { auto: object } | { any: object } | { tool: { name: string } };
}

export interface BedrockMessage {
  role: 'user' | 'assistant';
  content: BedrockMessageContent[];
}

export interface BedrockSystemContent {
  text: string;
}

export interface BedrockInferenceConfig {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stopSequences?: string[];
}

export interface BedrockRequest {
  modelId: string;
  messages: BedrockMessage[];
  system?: Array<BedrockSystemContent | BedrockCachePoint>;
  inferenceConfig?: BedrockInferenceConfig;
  toolConfig?: BedrockToolConfig;
  /** What only this model knows: automatic caching, thinking and effort of Claude. */
  additionalModelRequestFields?: {
    cache_control?: AnthropicCacheControl;
    thinking?: Record<string, unknown>;
    output_config?: { effort: string };
  };
  // Note: Bedrock Converse API doesn't support streaming in all regions/models
}

export type BedrockStopReason =
  | 'end_turn'
  | 'tool_use'
  | 'max_tokens'
  | 'stop_sequence'
  | 'content_filtered'
  | (string & {});

/**
 * Without an entry, a reason counts as `stop`.
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html
 */
const BEDROCK_FINISH_REASONS: ReadonlyMap<string, FinishReason> = new Map([
  ['end_turn', 'stop'],
  ['tool_use', 'tool_calls'],
  ['stop_sequence', 'stop'],
  ['max_tokens', 'length'],
  ['model_context_window_exceeded', 'length'],
  ['content_filtered', 'content_filter'],
  ['guardrail_intervened', 'content_filter'],
  ['malformed_model_output', 'error'],
  ['malformed_tool_use', 'error'],
]);

/** https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_TokenUsage.html */
export interface BedrockUsage {
  /** Without the ones that were read from the cache or written to it. */
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  /** What was written, by lifetime. */
  cacheDetails?: Array<{ inputTokens: number; ttl: '5m' | '1h' }>;
}

export interface BedrockResponse {
  output: {
    message: {
      role: 'assistant';
      content: Array<{ text: string } | BedrockToolUseContent | BedrockReasoningContent>;
    };
  };
  stopReason: BedrockStopReason;
  usage?: BedrockUsage;
  metrics?: {
    latencyMs: number;
  };
}

export interface BedrockStreamChunk {
  messageStart?: { role: 'assistant' };
  contentBlockStart?: {
    start?: { toolUse?: { toolUseId: string; name: string } };
    contentBlockIndex: number;
  };
  contentBlockDelta?: {
    delta: {
      text?: string;
      toolUse?: { input: string };
      reasoningContent?: { text?: string; signature?: string; redactedContent?: string };
    };
    contentBlockIndex: number;
  };
  contentBlockStop?: { contentBlockIndex: number };
  messageStop?: { stopReason: BedrockStopReason };
  metadata?: {
    usage: BedrockUsage;
    metrics?: {
      latencyMs: number;
    };
  };
}

/**
 * The HTTP status that each error of a stream has. For `modelStreamErrorException`
 * AWS says to retry, although the status does not.
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ConverseStream.html
 */
const BEDROCK_STREAM_ERRORS: ReadonlyMap<string, number> = new Map([
  ['validationexception', 400],
  ['modeltimeoutexception', 408],
  ['modelstreamerrorexception', 424],
  ['throttlingexception', 429],
  ['internalserverexception', 500],
  ['internalfailure', 500],
  ['serviceunavailableexception', 503],
]);

/** Marks an event as an error when its name does not say so. */
const ERROR_PREFIX = 'error:';

const isStreamError = (name: string): boolean =>
  name.startsWith(ERROR_PREFIX) || name.endsWith('Exception');

/** The failure for an error that Bedrock sent inside a stream. */
function streamError(
  backendName: string,
  name: string,
  value: unknown,
  redactor: Redactor
): Parameters<typeof streamFailureChunk>[0] {
  const type = name.replace(ERROR_PREFIX, '');
  const text = streamedErrorText(value).trim();
  const status = BEDROCK_STREAM_ERRORS.get(type.toLowerCase());
  return {
    code: ErrorCode.PROVIDER_ERROR,
    message: `${backendName} stream error: ${redactor.text(text ? `${type}: ${text}` : type)}`,
    details: { ...streamedErrorDetails(status), ...(status === 424 && { retryable: true }) },
  };
}

const offersTools = ({ tools, toolChoice }: Pick<IRChatRequest, 'tools' | 'toolChoice'>) =>
  Boolean(tools?.length) && toolChoice !== 'none';

/** What AWS takes in place of a name or an id that it refuses. */
interface SentAs {
  sent(value: string): string;
  /** The value of the request for the one that AWS gives back. */
  original(sent: string): string;
}

/** AWS takes 1 to 64 characters of each. */
const MAX_LENGTH = 64;
const REFUSED_IN_NAME = /[^a-zA-Z0-9_-]/gu;
const REFUSED_IN_ID = /[^a-zA-Z0-9_.:-]/gu;

/**
 * Values that AWS takes stay as they are. In any other `_` replaces what is refused, and what is
 * too long is cut, with a number at the end where two would become the same. As the order of a
 * conversation stays, so do the replacements in its next turns.
 */
function sentAs(values: Iterable<string>, refused: RegExp): SentAs {
  const all = new Set(values);
  const replace = (value: string) => value.replace(refused, '_').slice(0, MAX_LENGTH) || '_';
  const taken = new Set([...all].filter((value) => replace(value) === value));
  const toSent = new Map<string, string>();
  const toOriginal = new Map<string, string>();
  /** The next number for values that start the same, so that many of them take no long search. */
  const next = new Map<string, number>();
  for (const value of all) {
    if (taken.has(value)) {
      continue;
    }
    const base = replace(value);
    const start = base.slice(0, MAX_LENGTH - 8);
    let sent = base;
    let count = next.get(start) ?? 2;
    for (; taken.has(sent); count++) {
      const end = `_${count}`;
      sent = base.slice(0, MAX_LENGTH - end.length) + end;
    }
    next.set(start, count);
    taken.add(sent);
    toSent.set(value, sent);
    toOriginal.set(sent, value);
  }
  return {
    sent: (value) => toSent.get(value) ?? value,
    original: (sent) => toOriginal.get(sent) ?? sent,
  };
}

const blocksOf = ({ messages }: Pick<IRChatRequest, 'messages'>): MessageContent[] =>
  messages.flatMap(({ content }) => (typeof content === 'string' ? [] : content));

const toolNames = (request: IRChatRequest): SentAs =>
  sentAs(
    [
      ...(request.tools ?? []).map(({ name }) => name),
      ...(typeof request.toolChoice === 'object' ? [request.toolChoice.name] : []),
      ...blocksOf(request).flatMap((block) => (block.type === 'tool_use' ? [block.name] : [])),
    ],
    REFUSED_IN_NAME
  );

const toolUseIds = (request: IRChatRequest): SentAs =>
  sentAs(
    blocksOf(request).flatMap((block) =>
      block.type === 'tool_use' ? [block.id] : block.type === 'tool_result' ? [block.toolUseId] : []
    ),
    REFUSED_IN_ID
  );

/**
 * The tools of a request. There is no choice `none`, so that leaves them out.
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ToolConfiguration.html
 */
function toolConfig(
  { tools, toolChoice }: IRChatRequest,
  names: SentAs,
  cachePointOf: (marked: MessageContent | IRTool) => BedrockCachePoint[]
): BedrockToolConfig | undefined {
  if (!offersTools({ tools, toolChoice })) {
    return undefined;
  }
  return {
    tools: tools!.flatMap((tool) => [
      {
        toolSpec: {
          name: names.sent(tool.name),
          // An empty one is refused.
          ...(tool.description && { description: tool.description }),
          inputSchema: { json: tool.parameters as unknown as Record<string, unknown> },
        },
      },
      ...cachePointOf(tool),
    ]),
    ...(toolChoice && {
      toolChoice:
        typeof toolChoice === 'object'
          ? { tool: { name: names.sent(toolChoice.name) } }
          : toolChoice === 'required'
            ? { any: {} }
            : { auto: {} },
    }),
  };
}

const isToolUse = ({ type }: MessageContent): boolean => type === 'tool_use';
const isToolResult = (block: BedrockMessageContent): boolean => 'toolResult' in block;

/** The payload of an exception. Its name says what failed, also when this is not JSON. */
function errorValue(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return payload;
  }
}

/** The events of a binary message: its name is in the headers, the payload has no wrapper. */
function readMessage(
  headers: ReadonlyMap<string, string>,
  payload: string
): Array<[string, unknown]> {
  switch (headers.get(':message-type')) {
    case 'event':
      return payload ? [[headers.get(':event-type') ?? '', JSON.parse(payload)]] : [];
    case 'exception':
      return [
        [ERROR_PREFIX + (headers.get(':exception-type') ?? 'exception'), errorValue(payload)],
      ];
    case 'error':
      return [
        [
          ERROR_PREFIX + (headers.get(':error-code') ?? 'error'),
          headers.get(':error-message') ?? '',
        ],
      ];
    default:
      return [];
  }
}

/** The events of a line of JSON, which has each event under its name. */
function readLine(line: string): Array<[string, unknown]> {
  return Object.entries((JSON.parse(line) as object | null) ?? {});
}

/**
 * The decoder for a body that starts with `first`. Some proxies send a line of JSON for
 * each event instead of the binary messages of AWS. A message starts with its length, so
 * its first byte is at most 2, and that is no way to start a line.
 */
function decoderFor(response: Response, first: Uint8Array): EventStreamDecoder | JSONLines {
  const declared = /^\s*application\/vnd\.amazon\.eventstream\b/i;
  return declared.test(response.headers.get('content-type') ?? '') || first[0]! <= 2
    ? new EventStreamDecoder()
    : new JSONLines();
}

/** Given to a decoder at the end of the body, for a last line without a line break. */
const END_OF_LINE = new Uint8Array(0);

/** Splits a body into lines, without those that carry nothing. */
class JSONLines {
  private readonly decoder = new TextDecoder();
  private buffer = '';
  readonly incomplete = false;

  push(bytes: Uint8Array): Array<{ line: string }> {
    const ended = bytes === END_OF_LINE;
    this.buffer += ended
      ? `${this.decoder.decode()}\n`
      : this.decoder.decode(bytes, { stream: true });
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return lines.filter((line) => !isIdleLine(line)).map((line) => ({ line }));
  }
}

export interface AWSBedrockConfig extends BackendAdapterConfig {
  region?: string; // AWS region (default: 'us-east-1')
  awsAccessKeyId?: string; // AWS credentials
  awsSecretAccessKey?: string;
  awsSessionToken?: string; // Optional session token
}

// ============================================================================
// AWS Signature Version 4 (SigV4) Request Signing
//
// Implements the SigV4 algorithm directly (canonical request, string-to-
// sign, signing-key derivation, signature) on top of the Web Crypto API --
// no AWS SDK dependency needed. See:
// https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html
// ============================================================================

/**
 * Input to `signAwsRequestV4`. All fields are the already-resolved values
 * for a single request; the caller is responsible for choosing which
 * headers should be signed (every key in `headers` is included in
 * `SignedHeaders`/`CanonicalHeaders`).
 */
export interface SigV4SignInput {
  /** HTTP method, e.g. 'POST'. */
  readonly method: string;
  /**
   * Absolute request path (e.g. '/model/foo/converse'), as it is sent. It is encoded here once
   * more, as AWS wants it for all services but S3: `%2F` is signed as `%252F`.
   */
  readonly path: string;
  /** Canonical (already URI-encoded, sorted, '&'-joined) query string, or ''. */
  readonly canonicalQueryString?: string;
  /** Headers to sign, keyed by name (any casing) -> value. Must include at least `host`. */
  readonly headers: Record<string, string>;
  /** Raw request body (empty string if none). */
  readonly body: string;
  /** AWS region, e.g. 'us-east-1'. */
  readonly region: string;
  /** AWS service code, e.g. 'bedrock'. */
  readonly service: string;
  /** AWS access key ID. */
  readonly accessKeyId: string;
  /** AWS secret access key. */
  readonly secretAccessKey: string;
  /** X-Amz-Date value, format YYYYMMDDTHHMMSSZ (must match the `x-amz-date` header, if present). */
  readonly amzDate: string;
}

export interface SigV4SignResult {
  readonly canonicalRequest: string;
  readonly stringToSign: string;
  readonly credentialScope: string;
  readonly signedHeaders: string;
  readonly signature: string;
  readonly authorizationHeader: string;
}

/**
 * URI-encode a single path/query segment per the SigV4 spec: every byte is
 * percent-encoded except the unreserved characters `A-Z a-z 0-9 - . _ ~`,
 * using uppercase hex. (`encodeURIComponent` leaves `! ' ( ) *` unencoded,
 * which AWS requires to be encoded too, so those are fixed up afterward.)
 */
function sigV4UriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/** URI-encode an absolute path, segment by segment, preserving '/'. */
function canonicalUri(path: string): string {
  if (!path) {
    return '/';
  }
  return path
    .split('/')
    .map((segment) => sigV4UriEncode(segment))
    .join('/');
}

/**
 * Resolve the Web Crypto `SubtleCrypto` implementation.
 *
 * SigV4 needs genuine SHA-256 and HMAC-SHA256, so -- unlike the cache-key
 * hashing in `@johnhenry/aimatey-middleware`, which is only an index and uses
 * a pure-JS FNV-1a -- this cannot be substituted with a non-cryptographic
 * stand-in. It uses Web Crypto rather than `node:crypto` so that the module
 * graph stays browser-safe: `packages/backend/src/index.ts` re-exports this
 * file, so a bare `node:crypto` import here breaks *every* consumer of
 * `@johnhenry/aimatey-backend` in browsers, webviews, Capacitor/Electron
 * renderers and edge runtimes, where bundlers externalize `crypto` and
 * `createHmac` is `undefined` at runtime. `globalThis.crypto.subtle` is
 * available in Node 18+, browsers, Deno, Bun and edge runtimes alike.
 */
function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new ProviderError({
      code: ErrorCode.PROVIDER_ERROR,
      message:
        'AWS Bedrock SigV4 signing requires the Web Crypto API ' +
        '(globalThis.crypto.subtle), which is unavailable in this runtime. ' +
        'It is present in Node 18+, browsers, Deno, Bun and edge runtimes.',
      isRetryable: false,
      provenance: { backend: 'aws-bedrock-backend' },
    });
  }
  return subtle;
}

const sigV4TextEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(data: string): Promise<string> {
  const digest = await getSubtleCrypto().digest('SHA-256', sigV4TextEncoder.encode(data));
  return toHex(new Uint8Array(digest));
}

// `Uint8Array<ArrayBuffer>` (not the default `Uint8Array<ArrayBufferLike>`)
// because TypeScript 5.7+ made Uint8Array generic over its backing buffer and
// `SubtleCrypto` only accepts a non-shared `ArrayBuffer`.
async function hmac(key: Uint8Array<ArrayBuffer>, data: string): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = getSubtleCrypto();
  const cryptoKey = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await subtle.sign('HMAC', cryptoKey, sigV4TextEncoder.encode(data)));
}

/** Derive the SigV4 signing key: HMAC chain over date -> region -> service -> 'aws4_request'. */
async function deriveSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string
): Promise<Uint8Array<ArrayBuffer>> {
  const kDate = await hmac(sigV4TextEncoder.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

/**
 * Compute an AWS SigV4 `Authorization` header value (and the intermediate
 * canonical request / string-to-sign, for testing) for a single request.
 */
export async function signAwsRequestV4(input: SigV4SignInput): Promise<SigV4SignResult> {
  const { method, path, headers, body, region, service, accessKeyId, secretAccessKey, amzDate } =
    input;
  const canonicalQueryString = input.canonicalQueryString ?? '';
  const dateStamp = amzDate.slice(0, 8);

  // Canonical headers: lowercase name, normalized value, sorted by name.
  //
  // Header *values* keep their case (AWS vector `post-header-value-case`);
  // only the name is lowercased. Values are trimmed and any run of internal
  // whitespace is collapsed to a single space, which the spec requires
  // ("trim any leading or trailing spaces / convert sequential spaces to a
  // single space") and AWS's own vectors exercise: `get-header-value-trim`
  // canonicalizes `"a   b   c"` to `"a b c"` -- note the collapsing applies
  // inside quoted strings too -- and `get-header-value-multiline` folds a
  // continuation-line value down to `value1 value2 value3`.
  const headerEntries = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalHeaders = headerEntries.map(([name, value]) => `${name}:${value}\n`).join('');
  const signedHeaders = headerEntries.map(([name]) => name).join(';');
  const hashedPayload = await sha256Hex(body);

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri(path),
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    hashedPayload,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await deriveSigningKey(secretAccessKey, dateStamp, region, service);
  const signature = toHex(await hmac(signingKey, stringToSign));

  const authorizationHeader =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    canonicalRequest,
    stringToSign,
    credentialScope,
    signedHeaders,
    signature,
    authorizationHeader,
  };
}

/** The formats of images that Converse takes. */
const IMAGE_FORMATS = new Map<string | undefined, 'png' | 'jpeg' | 'gif' | 'webp'>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/jpg', 'jpeg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
]);

const imageFormat = (source: MediaContent['source']) => IMAGE_FORMATS.get(inlineImageType(source));

function toImage(block: MessageContent): BedrockImageContent | undefined {
  const format = block.type === 'image' && imageFormat(block.source);
  return format && block.type === 'image' && block.source.type === 'base64'
    ? { image: { format, source: { bytes: block.source.data } } }
    : undefined;
}

const SENT_MEDIA: SentMedia = {
  image: (source) => imageFormat(source) !== undefined,
  parameters: ['stopSequences'],
};

/**
 * The models that take an image in the result of a tool.
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ToolResultContentBlock.html
 */
const IMAGE_IN_RESULT = /anthropic\.claude-(?!v2|instant)|amazon\.nova-(?!micro)/;

type BedrockToolResult = Extract<BedrockMessageContent, { toolResult: unknown }>['toolResult'];

/** The result of a tool for `model`. A blank text is refused. */
function toolResultContent(
  content: ToolResultContent['content'],
  model: string
): BedrockToolResult['content'] {
  if (typeof content !== 'string' && IMAGE_IN_RESULT.test(model) && content.some(toImage)) {
    return content
      .map((block) => toImage(block) ?? { text: contentToNote(block) })
      .filter((block) => !('text' in block) || block.text.trim());
  }
  const text = toolResultText(content);
  return text ? [{ text }] : [];
}

/**
 * Where a model takes a `cachePoint`; `undefined` for nowhere. It refuses one that it does not know.
 * https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
 */
function cachingOf(model: string) {
  if (/anthropic\.claude-(?!v2|instant|3-)/.test(model)) {
    return {
      tools: true,
      // Not Claude 4 and 4.1
      hour: !/claude-(?:opus|sonnet)-4-(?:1-|20)/.test(model),
      automatic: /claude-(?:haiku-4-5|sonnet-4-6|opus-4-[78]|(?:opus|sonnet|haiku)-5)/.test(model),
    };
  }
  return /amazon\.nova-(?:2-)?(?:lite|pro|micro)/.test(model)
    ? { tools: false, hour: false, automatic: false }
    : undefined;
}

/** The mark of a block. A `cachePoint` cannot be inside a result, so it follows the whole one. */
const markOf = (block: MessageContent): AnthropicCacheControl | undefined =>
  anthropicCacheControl(block) ??
  (block.type === 'tool_result' && typeof block.content !== 'string'
    ? block.content.map(anthropicCacheControl).find(Boolean)
    : undefined);

/** `inputTokens` leaves out what the cache has to do with, like the usage of Anthropic's API. */
function usageToIR(usage: BedrockUsage): IRUsage {
  const written = (ttl: '5m' | '1h') =>
    (usage.cacheDetails ?? []).reduce((n, d) => (d.ttl === ttl ? n + d.inputTokens : n), 0);
  return cacheUsageToIR(
    {
      input_tokens: usage.inputTokens,
      cache_read_input_tokens: usage.cacheReadInputTokens,
      cache_creation_input_tokens: usage.cacheWriteInputTokens,
      ...(usage.cacheDetails?.length && {
        cache_creation: {
          ephemeral_5m_input_tokens: written('5m'),
          ephemeral_1h_input_tokens: written('1h'),
        },
      }),
    },
    usage.outputTokens
  );
}

/**
 * Whether the reasoning of a model is Claude's. The ARN of an application inference profile does
 * not name its model.
 */
const isClaude = (model: string): boolean =>
  /anthropic\.claude|application-inference-profile/.test(model);

/** The `output_config` that an Anthropic client sent, without its schema. Only `effort` goes on. */
function outputConfigOf(request: IRChatRequest): { effort?: string; others: string[] } {
  const { effort, ...others } = (nativeFields(request, 'anthropic').output_config ?? {}) as {
    effort?: unknown;
  };
  return { ...(typeof effort === 'string' && { effort }), others: Object.keys(others) };
}

/** The request without the warning of the frontend for `output_config`, if its effort is sent. */
function acceptEffort(request: IRChatRequest): IRChatRequest {
  const { effort, others } = outputConfigOf(request);
  const { warnings } = request.metadata;
  if (effort === undefined || !warnings) {
    return request;
  }
  const left = warnings.flatMap((warning) =>
    warning.field === 'output_config' && warning.source === 'anthropic-frontend'
      ? others.map((field) => droppedFieldWarning(`output_config.${field}`, warning.source!))
      : [warning]
  );
  return {
    ...request,
    metadata: { ...request.metadata, warnings: left.length > 0 ? left : undefined },
  };
}

/** The reasoning of Claude as a block of its own API, which is how the IR carries it. */
function toThinking({
  reasoningContent,
}: BedrockReasoningContent): AnthropicThinkingBlock | undefined {
  if ('redactedContent' in reasoningContent) {
    return { type: 'redacted_thinking', data: reasoningContent.redactedContent };
  }
  const { text = '', signature } = reasoningContent.reasoningText ?? {};
  // Without a signature it cannot go back.
  return signature ? { type: 'thinking', thinking: text, signature } : undefined;
}

function fromThinking(block: AnthropicThinkingBlock): BedrockReasoningContent[] {
  if (block.type === 'redacted_thinking') {
    return [{ reasoningContent: { redactedContent: block.data as string } }];
  }
  const { thinking, signature } = block as { thinking?: string; signature?: string };
  return signature
    ? [{ reasoningContent: { reasoningText: { text: thinking ?? '', signature } } }]
    : [];
}

const hasThinking = (message: IRMessage): boolean =>
  restoreAnthropicThinking(message, []).some(isAnthropicThinking);

/** A block with what Bedrock gets of it: notes for some media, and names and ids that it takes. */
function blockAsSent(
  block: MessageContent,
  names: SentAs,
  ids: SentAs,
  imageInResult: boolean
): MessageContent {
  switch (block.type) {
    case 'text':
      // Without a block or citations that only the Anthropic API knows
      return withAnthropicCacheControl(
        { type: 'text', text: block.text },
        { cache_control: anthropicCacheControl(block) }
      );
    case 'tool_use':
      return { ...block, id: ids.sent(block.id), name: names.sent(block.name) };
    case 'tool_result':
      return {
        ...block,
        toolUseId: ids.sent(block.toolUseId),
        content:
          typeof block.content === 'string'
            ? block.content
            : block.content.map((part) =>
                part.type === 'image' && !imageInResult
                  ? { type: 'text' as const, text: contentToNote(part) }
                  : (blockAsSent(part, names, ids, imageInResult) as typeof part)
              ),
      };
    default:
      return toImage(block) ? block : { type: 'text', text: contentToNote(block) };
  }
}

/**
 * The messages and tools with what Bedrock gets of them. Without tools, calls are text there. So
 * the thinking of an answer with a call, which was made with tools, does not fit then, also when
 * a client that keeps its own history sent it, without a fingerprint: it gets one that never fits.
 */
function asSent(request: IRChatRequest, modelId: string): IRChatRequest {
  const names = toolNames(request);
  const ids = toolUseIds(request);
  const tools = offersTools(request) ? request.tools : undefined;
  const messages = tools
    ? request.messages
    : toolBlocksToText(
        request.messages.map((message) =>
          hasThinking(message) && blocksOf({ messages: [message] }).some(isToolUse)
            ? {
                ...message,
                metadata: {
                  ...message.metadata,
                  anthropic: { ...(message.metadata?.anthropic as object), prefix: '' },
                },
              }
            : message
        )
      );
  return {
    ...request,
    tools: tools?.map((tool) => ({ ...tool, name: names.sent(tool.name) })),
    messages: messages.map((message) =>
      typeof message.content === 'string'
        ? message
        : {
            ...message,
            content: message.content.map((block) =>
              blockAsSent(block, names, ids, IMAGE_IN_RESULT.test(modelId))
            ),
          }
    ),
  };
}

/**
 * The request as Claude's own API would get it. With it, the check whether earlier thinking still
 * fits is the one of the Anthropic backend, so a conversation can go on there, and the reverse.
 * `undefined` for content that the API has no place for.
 */
function asAnthropic(request: IRChatRequest, modelId: string): AnthropicRequest | undefined {
  try {
    const sent = asSent(request, modelId);
    return createAnthropicConverter().fromIR({
      ...sent,
      // Here the schema is an instruction. It is first, as thinking before a later one is left out.
      messages: buildStructuredOutputFallbackMessages([], request.responseFormat).concat(
        sent.messages
      ),
      responseFormat: undefined,
      parameters: { ...request.parameters, model: modelId.replace(/-v\d+(?::\d+)?$/, '') },
    });
  } catch {
    return undefined;
  }
}

/** `answer` with a record of what it was made with, if it has thinking. */
function withPrefix(answer: IRMessage, request: IRChatRequest, modelId: string): IRMessage {
  if (!hasThinking(answer)) {
    return answer;
  }
  const body = asAnthropic(request, modelId);
  const converted = asAnthropic({ ...request, messages: [answer] }, modelId)?.messages.at(-1);
  return body && converted ? recordPrefix(answer, converted, body) : answer;
}

/**
 * The name of a model for a client. An ARN has the number of the AWS account in it, so only the
 * last part of it is given. It may be encoded for the path already.
 */
function nameOf(modelId: string): string {
  // Not `decodeURIComponent()`, which throws for a lone `%`
  const plain = modelId.replace(/%3a/gi, ':').replace(/%2f/gi, '/').replace(/%20/g, ' ').trim();
  if (!/^arn:/i.test(plain)) {
    return modelId;
  }
  return plain.slice((plain.includes('/') ? plain.indexOf('/') : plain.lastIndexOf(':')) + 1);
}

/**
 * The path of a call. The model is one segment of it, so the `/` of an ARN is encoded. What is
 * encoded in the id already is not encoded again: no id of Bedrock has a `%` in it.
 */
function pathOf(modelId: string, operation: string): string {
  // Every second part is an encoded character
  const segment = modelId
    .trim()
    .split(/(%[0-9a-f]{2})/i)
    .map((part, i) => (i % 2 ? part : sigV4UriEncode(part).replaceAll('%3A', ':')))
    .join('');
  return `/model/${segment}/${operation}`;
}

/** A request, and what became of its marks for caching. */
interface Converted {
  body: BedrockRequest;
  /** How many answers were sent without their thinking. */
  dropped: number;
  /** How many are at another place. */
  moved: number;
  /** How many have a shorter lifetime. */
  shortened: number;
}

// ============================================================================
// AWS Bedrock Backend Adapter
// ============================================================================

/**
 * Backend adapter for AWS Bedrock Converse API.
 *
 * Features:
 * - Unified API for multiple foundation models
 * - AWS SigV4 authentication
 * - Vision support (select models)
 * - Function calling (select models; some have it only without streaming)
 * - Enterprise features (VPC, encryption, compliance)
 * - Pay-per-use pricing
 *
 * Note: This adapter requires AWS credentials. Authentication can be provided via:
 * 1. Config (awsAccessKeyId, awsSecretAccessKey, awsSessionToken)
 * 2. Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 * 3. IAM roles (when running on AWS infrastructure)
 */
export class AWSBedrockBackendAdapter implements BackendAdapter<BedrockRequest, BedrockResponse> {
  readonly metadata: AdapterMetadata;
  private readonly config: AWSBedrockConfig;
  private readonly region: string;
  private readonly baseURL: string;

  constructor(config: AWSBedrockConfig) {
    this.config = config;
    this.region = config.region || process.env.AWS_REGION || 'us-east-1';

    // Construct base URL from region
    this.baseURL = config.baseURL || `https://bedrock-runtime.${this.region}.amazonaws.com`;

    this.metadata = {
      name: 'aws-bedrock-backend',
      version: '1.0.0',
      provider: 'AWS Bedrock',
      capabilities: {
        streaming: true, // Note: Not supported in all regions/models
        multiModal: true, // Vision supported in some models
        tools: true, // Function calling (select models)
        structuredOutput: 'fallback',
        maxContextTokens: 200000, // Claude 3 models support 200K
        systemMessageStrategy: 'separate-parameter', // Uses system field
        supportsMultipleSystemMessages: true,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 4,
      },
      config: {
        baseURL: this.baseURL,
        region: this.region,
      },
    };
  }

  /**
   * Convert IR to Bedrock format.
   */
  public fromIR(request: IRChatRequest): BedrockRequest {
    return this.convert(request).body;
  }

  private convert(request: IRChatRequest): Converted {
    const modelId = this.resolveModelId(request);
    const caching = cachingOf(modelId);
    let shortened = 0;
    const toCachePoint = ({ ttl }: AnthropicCacheControl): BedrockCachePoint => {
      if (ttl === '1h' && !caching?.hour) {
        shortened++;
      }
      return { cachePoint: { type: 'default', ...(ttl === '1h' && caching?.hour && { ttl }) } };
    };
    const names = toolNames(request);
    const ids = toolUseIds(request);
    const tools = toolConfig(request, names, (tool) => {
      const mark = caching?.tools ? anthropicCacheControl(tool) : undefined;
      return mark ? [toCachePoint(mark)] : [];
    });
    const allMessages = buildStructuredOutputFallbackMessages(
      // Bedrock refuses the calls and results of a conversation without `toolConfig`.
      tools ? request.messages : toolBlocksToText(request.messages),
      request.responseFormat
    );
    const { messages, systemParameter } = normalizeSystemMessages(
      allMessages,
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const answers = isClaude(modelId) ? messages.filter(hasThinking) : [];
    // Earlier thinking is dropped before later one.
    const dropped =
      answers.length > 0
        ? answers.length - countThinking(asAnthropic(request, modelId)?.messages ?? [])
        : 0;
    const kept = new Set(answers.slice(dropped));

    /** The blocks that a `cachePoint` follows. */
    const marks = new Map<BedrockMessageContent, AnthropicCacheControl>();
    const perMessage: BedrockMessage[] = messages.flatMap((msg) => {
      const role = msg.role === 'assistant' ? 'assistant' : 'user';
      const convert = (block: MessageContent): BedrockMessageContent => {
        if (block.type === 'text') {
          return { text: block.text };
        }
        if (block.type === 'tool_use') {
          return {
            toolUse: {
              toolUseId: ids.sent(block.id),
              name: names.sent(block.name),
              input: block.input,
            },
          };
        }
        if (block.type === 'tool_result') {
          return {
            toolResult: {
              toolUseId: ids.sent(block.toolUseId),
              content: toolResultContent(block.content, modelId),
              ...(block.isError && { status: 'error' as const }),
            },
          };
        }
        return toImage(block) ?? { text: contentToNote(block) };
      };
      const blocks: readonly MessageContent[] =
        typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : msg.content;
      const content = (kept.has(msg) ? restoreAnthropicThinking(msg, blocks) : blocks).flatMap(
        (block): BedrockMessageContent[] => {
          if (isAnthropicThinking(block)) {
            return fromThinking(block);
          }
          const converted = convert(block);
          const mark = caching && markOf(block);
          if (mark) {
            marks.set(converted, mark);
          }
          return [converted];
        }
      );
      // An answer with nothing but thinking that is not sent
      if (hasThinking(msg) && content.every((b) => 'text' in b && !b.text)) {
        return [];
      }

      // A blank text beside a call is refused too.
      return content.some((block) => 'toolUse' in block)
        ? [{ role, content: content.filter((block) => !('text' in block) || block.text.trim()) }]
        : [{ role, content }];
    });

    // Converse rejects a conversation that does not alternate between user and
    // assistant, so adjacent same-role messages (two user messages, a
    // generateObject retry correction after the caller's last user message)
    // become one message with the content blocks joined in order.
    const bedrockMessages: BedrockMessage[] = [];
    for (const message of perMessage) {
      const previous = bedrockMessages[bedrockMessages.length - 1];
      if (previous && previous.role === message.role) {
        previous.content.push(...message.content);
      } else {
        bedrockMessages.push({ role: message.role, content: [...message.content] });
      }
    }

    // The results of parallel calls are now in one message. Claude wants them before the text.
    let moved = 0;
    for (const message of bedrockMessages) {
      const before = message.content;
      const ordered = before.some(isToolResult)
        ? [...before.filter(isToolResult), ...before.filter((block) => !isToolResult(block))]
        : before;
      moved += ordered.filter((block, i) => marks.has(block) && block !== before[i]).length;
      message.content = ordered.flatMap((block) => {
        const mark = marks.get(block);
        return mark ? [block, toCachePoint(mark)] : [block];
      });
    }

    const sampling = resolveClaudeSampling(request, modelId, this.metadata.name);

    const automatic = request.parameters?.custom?.cache_control as
      | AnthropicCacheControl
      | undefined;
    const thinking = request.parameters?.custom?.thinking as Record<string, unknown> | undefined;
    const { effort } = outputConfigOf(request);
    const modelFields: BedrockRequest['additionalModelRequestFields'] = {
      ...(automatic && caching?.automatic && { cache_control: automatic }),
      ...(thinking && isClaude(modelId) && { thinking }),
      ...(effort !== undefined && isClaude(modelId) && { output_config: { effort } }),
    };
    const systemMessages = allMessages.filter(({ role }) => role === 'system');
    const isMarked = ({ content }: IRMessage) =>
      typeof content !== 'string' && content.some((block) => anthropicCacheControl(block));

    const bedrockRequest: BedrockRequest = {
      modelId,
      messages: bedrockMessages,
      inferenceConfig: {
        temperature: sampling.temperature,
        maxTokens: request.parameters?.maxTokens,
        topP: sampling.topP,
        stopSequences: request.parameters?.stopSequences
          ? [...request.parameters.stopSequences]
          : undefined,
      },
      ...(tools && { toolConfig: tools }),
      ...(Object.keys(modelFields).length > 0 && { additionalModelRequestFields: modelFields }),
    };

    // Add system messages
    if (caching && systemMessages.some(isMarked)) {
      // Each text by itself, as a point can follow each
      const blocks = convertSystem(systemMessages) as Array<{
        text: string;
        cache_control?: AnthropicCacheControl;
      }>;
      bedrockRequest.system = blocks?.flatMap(({ text, cache_control }) =>
        cache_control ? [{ text }, toCachePoint(cache_control)] : [{ text }]
      );
    } else if (systemParameter) {
      if (typeof systemParameter === 'string') {
        bedrockRequest.system = [{ text: systemParameter }];
      } else {
        bedrockRequest.system = (systemParameter as any[]).map((msg: any) => ({
          text: typeof msg === 'string' ? msg : msg.text || JSON.stringify(msg),
        }));
      }
    }

    return { body: bedrockRequest, dropped, moved, shortened };
  }

  private resolveModelId(request: IRChatRequest): string {
    // Claude Haiku 4.5 has no on-demand throughput on Bedrock - the bare
    // 'anthropic.claude-haiku-4-5-...' model ID 400s with "on-demand
    // throughput isn't supported for this model". It must be invoked
    // through the 'global.' cross-region inference profile instead.
    return (
      request.parameters?.model ||
      this.config.defaultModel ||
      'global.anthropic.claude-haiku-4-5-20251001-v1:0'
    );
  }

  private thinkingWarnings(request: IRChatRequest): IRWarning[] {
    const dropped = request.messages.some(hasThinking) ? this.convert(request).dropped : 0;
    return dropped > 0 ? [droppedThinkingWarning(dropped, this.metadata.name)] : [];
  }

  private cacheWarnings(request: IRChatRequest): IRWarning[] {
    const marks = countRequestMarks(request);
    if (marks === 0) {
      return [];
    }
    const { body, moved, shortened } = this.convert(request);
    const points = [
      ...(body.system ?? []),
      ...(body.toolConfig?.tools ?? []),
      ...body.messages.flatMap(({ content }) => content),
    ].filter((block) => 'cachePoint' in block);
    const sent = points.length + (body.additionalModelRequestFields?.cache_control ? 1 : 0);
    const { name } = this.metadata;
    return [
      ...cacheMarkWarnings(
        marks - sent,
        moved,
        name,
        `as ${nameOf(body.modelId)} does not take them there, or their blocks were left out`
      ),
      ...(shortened > 0
        ? [
            createWarning(
              'parameter-normalized',
              `${shortened} part(s) of the prompt are cached for 5 minutes and not for an hour, which ${nameOf(body.modelId)} does not have`,
              { field: 'cache_control', source: name }
            ),
          ]
        : []),
    ];
  }

  private withMediaWarning(request: IRChatRequest): IRChatRequest {
    // Without tools the results are written as text
    const modelId = this.resolveModelId(request);
    const inResult = offersTools(request) && IMAGE_IN_RESULT.test(modelId);
    return withMediaWarning(
      isClaude(modelId) ? acceptEffort(request) : request,
      this.metadata.name,
      {
        ...SENT_MEDIA,
        ...(isClaude(modelId) && { parameters: ['stopSequences', 'thinking'] }),
        ...(inResult && { imageInResult: (source) => imageFormat(source) !== undefined }),
      }
    );
  }

  /**
   * The request's warnings, plus those for sampling params that were left out, for marks for
   * caching, for thinking that was not sent, and for calls of tools that were written as text.
   */
  private warningsOf(request: IRChatRequest): readonly IRWarning[] | undefined {
    const sampling = resolveClaudeSampling(
      request,
      this.resolveModelId(request),
      this.metadata.name
    ).warnings;
    const cache = this.cacheWarnings(request);
    const thinking = this.thinkingWarnings(request);
    const more = [...thinking, ...cache];
    const warnings = more.length > 0 ? [...(sampling ?? []), ...more] : sampling;
    if (offersTools(request) || !hasToolBlocks(request.messages)) {
      return warnings;
    }
    return [
      ...(warnings ?? []),
      {
        category: 'tool-unsupported',
        severity: 'warning',
        message:
          'The request offers no tools, and Bedrock refuses tool calls and results without them; ' +
          'those in the messages were sent as text.',
        field: 'messages',
        source: this.metadata.name,
      },
    ];
  }

  /** The message of an answer. With Claude's reasoning, its blocks keep their order. */
  private withReasoning(
    content: BedrockResponse['output']['message']['content'],
    request: IRChatRequest,
    build: () => IRMessage
  ): IRMessage {
    const message = build();
    const modelId = this.resolveModelId(request);
    if (!isClaude(modelId)) {
      return message;
    }
    const names = toolNames(request);
    const { blocks, metadata } = takeAnthropicThinking(
      content.flatMap((block): Array<AnthropicThinkingBlock | TextContent | ToolUseContent> => {
        if ('reasoningContent' in block) {
          const thinking = toThinking(block);
          return thinking ? [thinking] : [];
        }
        if ('toolUse' in block) {
          const { toolUseId, name, input } = block.toolUse;
          // One that was cut has no object there
          return parseToolArguments(input)
            ? [{ type: 'tool_use', id: toolUseId, name: names.original(name), input }]
            : [];
        }
        return block.text ? [{ type: 'text', text: block.text }] : [];
      })
    );
    if (!metadata) {
      return message;
    }
    if (blocks.length === 0) {
      blocks.push({ type: 'text', text: '' });
    }
    // For a schema, the text is only the JSON of it.
    const inOrder = !request.responseFormat && (blocks.length > 1 || !message.content);
    return withPrefix(
      { ...message, ...(inOrder && { content: blocks }), metadata },
      request,
      modelId
    );
  }

  /**
   * Convert Bedrock response to IR.
   */
  public toIR(
    response: BedrockResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const { content } = response.output.message;
    const names = toolNames(originalRequest);
    const rawContent = content.map((block) => ('text' in block ? block.text : '')).join('');

    const message: IRMessage = this.withReasoning(content, originalRequest, () =>
      buildOpenAICompatResponseMessage(
        'assistant',
        originalRequest.responseFormat ? extractStructuredOutputJSON(rawContent) : rawContent,
        content.flatMap((block) =>
          'toolUse' in block
            ? [
                {
                  id: block.toolUse.toolUseId,
                  function: {
                    name: names.original(block.toolUse.name),
                    arguments: block.toolUse.input,
                  },
                },
              ]
            : []
        ),
        { finishReason: response.stopReason, backendName: this.metadata.name }
      )
    );

    return {
      message,
      finishReason: BEDROCK_FINISH_REASONS.get(response.stopReason) ?? 'stop',
      usage: response.usage && usageToIR(response.usage),
      metadata: {
        ...originalRequest.metadata,
        providerResponseId: '', // Bedrock doesn't provide a unique ID in Converse API
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
          // This provider does not report a served model. Setting it explicitly
          // stops an upstream hop's value, spread in above, from being
          // re-attributed to this backend — absent is acceptable, wrong is not.
          servedModel: undefined,
          requestedModel: nameOf(this.resolveModelId(originalRequest)),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs: response.metrics?.latencyMs || latencyMs,
          ...(originalRequest.responseFormat ? { responseFormatEnforced: false } : {}),
        },
        warnings: originalRequest.responseFormat
          ? [
              ...(this.warningsOf(originalRequest) ?? []),
              buildResponseFormatFallbackWarning(this.metadata.name),
            ]
          : this.warningsOf(originalRequest),
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  /**
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = this.withMediaWarning(request);
    const link = linkRequest(signal, this.config.timeout);
    try {
      const bedrockRequest = this.fromIR(request);

      const startTime = Date.now();
      const path = pathOf(bedrockRequest.modelId, 'converse');
      const response = await safeFetch(`${this.baseURL}${path}`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: await this.getHeaders('POST', path, JSON.stringify(bedrockRequest)),
        body: JSON.stringify(bedrockRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as BedrockResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'AWS Bedrock', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   * Note: Streaming support varies by model and region.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = this.withMediaWarning(request);
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const bedrockRequest = this.fromIR(request);

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const path = pathOf(bedrockRequest.modelId, 'converse-stream');
      const response = await safeFetch(`${this.baseURL}${path}`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: await this.getHeaders(
          'POST',
          path,
          JSON.stringify(bedrockRequest),
          'application/vnd.amazon.eventstream'
        ),
        body: JSON.stringify(bedrockRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      if (!response.body) {
        throw new StreamError({
          code: ErrorCode.STREAM_ERROR,
          message: 'No response body',
          provenance: { backend: this.metadata.name },
        });
      }
      let contentBuffer = '';
      const names = toolNames(request);
      const toolAssembler = new ToolCallAssembler();
      /** The id of the call in each content block. */
      const callIds = new Map<number, string>();
      const readsThinking = isClaude(bedrockRequest.modelId);
      const texts = new Map<number, string>();
      const thinking = new Map<number, AnthropicThinkingBlock>();
      /** An event of Claude's own API, for an Anthropic client. */
      const eventChunk = (event: object): IRStreamChunk => ({
        type: 'metadata',
        sequence: sequence++,
        providerMetadata: { anthropic: { event } },
      });
      const doneMessage = (): IRMessage => {
        const signed = new Map([...thinking].filter(([, block]) => block.signature || block.data));
        if (signed.size === 0) {
          return buildStreamDoneMessage(contentBuffer, toolAssembler.calls);
        }
        const calls = new Map(
          [...callIds].flatMap(([index, id]) => {
            const call = toolAssembler.calls.find((one) => one.id === id);
            return call ? [[index, call] as const] : [];
          })
        );
        const message = messageOfBlocks(signed, texts, new Map(), calls);
        return withPrefix(message, request, bedrockRequest.modelId);
      };

      const reader = response.body.getReader();
      let first: ReturnType<typeof reader.read> | undefined = reader.read();
      await first.catch(() => undefined);
      link.signal.throwIfAborted();
      link.started();

      yield {
        type: 'start',
        sequence: sequence++,
        metadata: {
          ...request.metadata,
          warnings: this.warningsOf(request),
          provenance: {
            ...request.metadata.provenance,
            backend: this.metadata.name,
            locality: 'external',
            servedModel: undefined,
            requestedModel: nameOf(this.resolveModelId(request)),
          },
        },
      };

      const redactor = redactorOf(response);
      let decoder: EventStreamDecoder | JSONLines | undefined;
      /** The answer is complete, and only the usage should follow. */
      let finished: { reason: FinishReason; until: number } | undefined;
      let usage: IRUsage | undefined;

      const done = (interrupted?: StreamDoneChunk['interrupted']): IRStreamChunk => ({
        type: 'done',
        sequence: sequence++,
        finishReason: finished!.reason,
        message: doneMessage(),
        ...(usage && { usage }),
        ...(interrupted && { interrupted }),
      });
      const broken = (failure: Parameters<typeof streamFailureChunk>[0]): IRStreamChunk =>
        finished
          ? done({ code: failure.code, message: failure.message })
          : streamFailureChunk(failure, sequence++);
      const interruption = (reason: string) => ({
        code: ErrorCode.STREAM_INTERRUPTED,
        message: `${this.metadata.name} stream was interrupted: ${reason}`,
        details: { partialLength: contentBuffer.length },
      });

      try {
        while (true) {
          const read = finished
            ? await readWithin(reader, Math.max(0, finished.until - performance.now()))
            : await (first ?? reader.read());
          first = undefined;
          if (!read) {
            yield broken(interruption(`not ended within ${STREAM_FINISH_GRACE_MS} ms`));
            return;
          }

          const bytes = read.value ?? END_OF_LINE;
          if (!read.done && bytes.length === 0) {
            continue;
          }
          decoder ??= decoderFor(response, bytes);
          for (const message of decoder.push(bytes)) {
            let events: Array<[string, unknown]>;
            const text =
              'line' in message ? message.line : new TextDecoder().decode(message.payload);
            try {
              events = 'line' in message ? readLine(text) : readMessage(message.headers, text);
            } catch (parseError) {
              // At the end of the body it is the start of a line: the stream was cut.
              if (read.done) {
                continue;
              }
              yield broken(unreadableFrameFailure(this.metadata.name, redactor, parseError, text));
              return;
            }

            for (const [name, value] of events) {
              if (isStreamError(name)) {
                yield broken(streamError(this.metadata.name, name, value, redactor));
                return;
              }
              const event = { [name]: value } as BedrockStreamChunk;

              const delta = event.contentBlockDelta?.delta?.text;
              if (delta) {
                // The answer goes on, so it was not finished.
                finished = undefined;
                contentBuffer += delta;
                const index = event.contentBlockDelta!.contentBlockIndex;
                texts.set(index, (texts.get(index) ?? '') + delta);
                const contentChunk: IRStreamChunk = {
                  type: 'content',
                  sequence: sequence++,
                  delta,
                  role: 'assistant',
                };
                yield includeBoth ? { ...contentChunk, accumulated: contentBuffer } : contentChunk;
              }

              const { contentBlockStart, contentBlockDelta, contentBlockStop } = event;
              const reasoning = contentBlockDelta?.delta?.reasoningContent;
              if (contentBlockDelta && reasoning && readsThinking) {
                finished = undefined;
                const index = contentBlockDelta.contentBlockIndex;
                const { text: thought, signature, redactedContent } = reasoning;
                const block = thinking.get(index);
                if (redactedContent) {
                  const content_block = {
                    type: 'redacted_thinking' as const,
                    data: redactedContent,
                  };
                  thinking.set(index, content_block);
                  yield eventChunk({ type: 'content_block_start', index, content_block });
                } else {
                  // Bedrock sends no start for it.
                  if (!block) {
                    const content_block = {
                      type: 'thinking' as const,
                      thinking: '',
                      signature: '',
                    };
                    yield eventChunk({ type: 'content_block_start', index, content_block });
                  }
                  const { thinking: before = '', signature: signed = '' } = (block ?? {}) as {
                    thinking?: string;
                    signature?: string;
                  };
                  thinking.set(index, {
                    type: 'thinking',
                    thinking: before + (thought ?? ''),
                    signature: signed + (signature ?? ''),
                  });
                  const deltaOf = signature
                    ? { type: 'signature_delta', signature }
                    : { type: 'thinking_delta', thinking: thought ?? '' };
                  yield eventChunk({ type: 'content_block_delta', index, delta: deltaOf });
                }
              }
              if (contentBlockStop && thinking.has(contentBlockStop.contentBlockIndex)) {
                const index = contentBlockStop.contentBlockIndex;
                yield eventChunk({ type: 'content_block_stop', index });
              }
              const call = contentBlockStart?.start?.toolUse;
              if (contentBlockStart && call) {
                finished = undefined;
                callIds.set(contentBlockStart.contentBlockIndex, call.toolUseId);
                yield* toolAssembler.ingest(
                  [{ id: call.toolUseId, function: { name: names.original(call.name) } }],
                  () => sequence++
                );
              }
              const input = contentBlockDelta?.delta?.toolUse?.input;
              if (contentBlockDelta && input) {
                finished = undefined;
                const id = callIds.get(contentBlockDelta.contentBlockIndex);
                yield* toolAssembler.ingest(
                  [{ ...(id && { id }), function: { arguments: input } }],
                  () => sequence++
                );
              }

              if (event.messageStop) {
                const { stopReason } = event.messageStop;
                const reason = BEDROCK_FINISH_REASONS.get(stopReason) ?? 'stop';
                if (isFailedFinishReason(reason)) {
                  yield streamFailureChunk(
                    failedFinishFailure(
                      this.metadata.name,
                      redactor.text(stopReason),
                      contentBuffer.length
                    ),
                    sequence++
                  );
                  return;
                }
                const invalid = toolAssembler.calls.find(({ args }) => !parseToolArguments(args));
                if (invalid && reason !== 'length' && reason !== 'content_filter') {
                  yield streamFailureChunk(
                    invalidToolArgumentsFailure(
                      this.metadata.name,
                      redactor.text(invalid.name),
                      contentBuffer.length
                    ),
                    sequence++
                  );
                  return;
                }
                finished = { reason, until: performance.now() + STREAM_FINISH_GRACE_MS };
              }

              if (event.metadata?.usage) {
                usage = usageToIR(event.metadata.usage);
              }
            }
            // The usage is the last event.
            if (finished && usage) {
              yield done();
              // Read the end of the body, so that the connection can be used again.
              await readWithin(reader, STREAM_DONE_DRAIN_MS).catch(() => undefined);
              return;
            }
          }

          if (read.done) {
            if (decoder.incomplete) {
              yield broken(interruption('it ended inside a message'));
            } else if (finished) {
              yield done();
            } else {
              yield broken(streamInterruptedFailure(this.metadata.name, contentBuffer.length));
            }
            return;
          }
        }
      } catch (error) {
        if (error instanceof CorruptEventStreamError) {
          yield broken(interruption(error.message));
        } else if (finished) {
          // Lost after the end of the answer: a retry would pay for it again.
          yield broken(interruption(error instanceof Error ? error.message : String(error)));
        } else {
          throw error;
        }
      } finally {
        reader.releaseLock();
      }
    } catch (error) {
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Get HTTP headers with real AWS SigV4 signing (see `signAwsRequestV4`
   * above). Computes an actual canonical request / string-to-sign /
   * signature using `awsAccessKeyId` + `awsSecretAccessKey`, rather than a
   * placeholder `Authorization` header.
   *
   * Header precedence is, lowest to highest:
   *
   * 1. transport defaults (`Content-Type`, `Accept`)
   * 2. `config.headers` supplied by the caller
   * 3. the computed SigV4 material
   *
   * The last step is the point of #103. `config.headers` used to be spread
   * last, so a caller could replace `Authorization`, `X-Amz-Date` or
   * `X-Amz-Security-Token` after signing. The signature is computed over
   * specific values, so substituting one produced a generic AWS signature
   * error that pointed nowhere near `config.headers`. Auth must not fail open.
   *
   * Caller headers still win over the transport defaults, which is deliberate:
   * the reported defect is about auth, and demoting `config.headers` below
   * *everything* would silently take away overrides that work today and are
   * none of signing's business.
   */
  private async getHeaders(
    method: string,
    path: string,
    body: string,
    accept = 'application/json'
  ): Promise<Record<string, string>> {
    const defaultHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: accept,
    };

    // Kept separate from the defaults so it can be applied *after* the caller's
    // headers rather than before them.
    const authHeaders: Record<string, string> = {};

    // If AWS credentials are provided in config, sign the request with SigV4.
    if (this.config.awsAccessKeyId && this.config.awsSecretAccessKey) {
      const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
      const host = safeURL(this.baseURL).host;

      const signedHeaders: Record<string, string> = {
        host,
        'x-amz-date': amzDate,
      };
      if (this.config.awsSessionToken) {
        signedHeaders['x-amz-security-token'] = this.config.awsSessionToken;
      }

      const { authorizationHeader } = await signAwsRequestV4({
        method,
        path,
        headers: signedHeaders,
        body,
        region: this.region,
        service: 'bedrock',
        accessKeyId: this.config.awsAccessKeyId,
        secretAccessKey: this.config.awsSecretAccessKey,
        amzDate,
      });

      authHeaders['Authorization'] = authorizationHeader;
      authHeaders['X-Amz-Date'] = amzDate;

      if (this.config.awsSessionToken) {
        authHeaders['X-Amz-Security-Token'] = this.config.awsSessionToken;
      }
    }

    // When no credentials are configured `authHeaders` is empty, so a caller
    // supplying their own `Authorization` (fronting proxy, sidecar signer)
    // still gets it through. There is no signature to protect in that case.
    return { ...defaultHeaders, ...this.config.headers, ...authHeaders };
  }

  /**
   * Health check.
   */
  healthCheck(): Promise<boolean> {
    try {
      // Bedrock doesn't have a dedicated health endpoint
      // We'll attempt a minimal request
      return Promise.resolve(true); // Simplified: should actually test connectivity
    } catch {
      return Promise.resolve(false);
    }
  }

  /**
   * Estimate cost at the prices of us-east-1. A global inference profile costs the same as
   * the model; there is no estimate for other profiles.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = this.resolveModelId(request).replace(/^global\./, '');
    return estimateListedCost('aws-bedrock', model, request);
  }
}
