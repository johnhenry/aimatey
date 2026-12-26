/**
 * Apple Foundation Models Backend Adapter
 *
 * Apple on-device AI (macOS 26+)
 *
 * Install: npm install @johnhenry/aimatey-native-apple
 *
 * Platform Requirements: macOS 26+, Apple Intelligence enabled
 *
 * Usage:
 *   ai-matey emulate-ollama --backend ./apple-backend.mjs run default
 *   ai-matey proxy --backend ./apple-backend.mjs --port 3000
 *
 * Note: Model name is metadata only
 */

import { AppleBackend } from '@johnhenry/aimatey-native-apple';

export default new AppleBackend({
  maximumResponseTokens: 2048,
  temperature: 0.7,
});
