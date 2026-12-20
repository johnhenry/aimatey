/**
 * Testing utilities and fixtures
 */

// Types
export type {
  FixtureMetadata,
  ChatFixture,
  StreamingFixture,
  Fixture,
  FixtureCollection,
  FixtureQuery,
} from './fixture-types.js';

// Type guards
export { isChatFixture, isStreamingFixture } from './fixture-types.js';

// Fixture loading
export {
  FIXTURES_DIR,
  loadFixture,
  loadProviderFixtures,
  findFixtures,
  clearFixtureCache,
  getFixtureCacheStats,
  loadFixtureCollection,
} from './fixture-loader.js';

// Fixture capture
export type { CaptureConfig } from './fixture-capture.js';
export {
  captureChat,
  captureStream,
  createCaptureMiddleware,
  bulkCapture,
} from './fixture-capture.js';

// Fixture helpers
export {
  createMockFromFixture,
  replayStreamWithTiming,
  createMocksFromFixtures,
  validateAgainstFixture,
  extractRequest,
  extractResponse,
  extractChunks,
  collectChunksToResponse,
  createConfigurableMock,
} from './fixture-helpers.js';

// Decision mocks
export type { MockDecisionBackendConfig, MockDecisionBackend } from './decision-mocks.js';
export { createMockDecisionBackend } from './decision-mocks.js';

// Test helpers and assertions
export {
  assertValidChatResponse,
  assertValidStreamChunk,
  assertValidChatRequest,
  assertValidMessage,
  assertValidMessageContent,
  assertResponseHasText,
  assertResponseHasToolUse,
  assertValidStreamSequence,
  buildChatRequest,
  buildMultiTurnRequest,
  extractTextFromResponse,
  extractToolUsesFromResponse,
  accumulateStreamText,
  estimateTokens,
  assertReasonableUsage,
} from './test-helpers.js';

// Property-based testing
export {
  SeededRandom,
  generateTextContent,
  generateUserMessage,
  generateAssistantMessage,
  generateSystemMessage,
  generateParameters,
  generateChatRequest,
  forAll,
  shrinkChatRequest,
  propertyValidRequest,
  propertyMultiTurnAlternates,
} from './property-testing.js';

// Decision calibration, name-invariance and dataset-capture helpers
// (also available Vitest-free from '@johnhenry/aimatey-testing/decisions')
export * from './decisions/index.js';

// Record/replay backend (browser-safe core also available from
// '@johnhenry/aimatey-testing/replay'; the Node file store from
// '@johnhenry/aimatey-testing/replay/file-store')
export * from './replay/index.js';
export type { FileReplayStore } from './replay/file-store.js';
export { createFileReplayStore } from './replay/file-store.js';
