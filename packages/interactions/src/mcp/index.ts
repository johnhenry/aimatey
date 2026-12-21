/**
 * `@johnhenry/aimatey-interactions/mcp`
 *
 * The interaction engine and the Model Context Protocol, in both
 * directions, with no dependency on an MCP SDK:
 *
 * - **In**: {@link createInteractionMcpTools} turns an engine into MCP tools
 *   and resources (menu, propose, state, event log), and
 *   {@link registerInteractionMcp} puts them on a server. Every proposal
 *   still goes through the validator.
 * - **Out**: {@link defineMcpIntents} declares, as data, the MCP call that
 *   follows an interaction's commit, and {@link createMcpOutbox} runs those
 *   calls and records each outcome as a validated event. Replaying a log
 *   never makes a call.
 *
 * @module
 */

export type {
  InteractionMcpResource,
  InteractionMcpSurface,
  InteractionMcpTool,
  InteractionMcpToolResult,
  JsonSchema,
  JsonSchemaType,
  McpCallToolResult,
  McpClientLike,
  McpContentBlock,
  McpReadResourceResult,
  McpServerLike,
  McpToolAnnotations,
  McpToolSchema,
} from './types.js';

export {
  MCP_INVALID_PARAMS,
  MCP_RESOURCE_NOT_FOUND,
  McpRequestError,
  McpSurfaceError,
  type McpSurfaceErrorCode,
} from './errors.js';

export { validateSchema, type SchemaIssue } from './schema.js';

export {
  DEFAULT_EVENT_PAGE,
  DEFAULT_MCP_PREFIX,
  ID_SCHEMA_PATTERN,
  MAX_EVENT_PAGE,
  createInteractionMcpTools,
  type InteractionMcpErrorCode,
  type InteractionMcpOptions,
  type InteractionMcpProposal,
  type McpFact,
} from './tools.js';

export {
  MCP_METHODS,
  createInteractionMcpHandlers,
  registerInteractionMcp,
  type InteractionMcpHandlers,
  type McpRequestKeys,
} from './register.js';

export {
  DEFAULT_MCP_MAX_EVENTS,
  DEFAULT_MCP_RESULT_ID,
  MCP_OUTCOMES,
  MCP_RESULT_GUARDS,
  MCP_RESULT_PARAMS,
  buildMcpArguments,
  defineMcpIntents,
  defineMcpResultInteraction,
  mcpOutboxState,
  type McpArgument,
  type McpConstant,
  type McpFinalOutcome,
  type McpIntentSpec,
  type McpIntents,
  type McpOutboxEntry,
  type McpOutcome,
  type McpResultInteractionOptions,
} from './intents.js';

export {
  DEFAULT_MCP_TIMEOUT_MS,
  createMcpOutbox,
  type McpBeforeCallInput,
  type McpDeferredRecord,
  type McpDispatchRecord,
  type McpFlushReport,
  type McpNumbersInput,
  type McpOutbox,
  type McpOutboxOptions,
  type McpOutboxProblem,
} from './outbox.js';
