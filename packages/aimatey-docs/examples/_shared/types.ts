/**
 * Shared TypeScript types for examples
 *
 * Common type definitions used across multiple examples.
 */

import type { OpenAIRequest, OpenAIResponse } from '@johnhenry/aimatey-frontend/openai';

/**
 * Example metadata for documentation
 */
export interface ExampleMetadata {
  title: string;
  description: string;
  category: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  prerequisites: string[];
  relatedExamples?: string[];
}

/**
 * Backend configuration for examples
 */
export interface BackendConfig {
  name: string;
  apiKey?: string;
  baseURL?: string;
  model: string;
  enabled: boolean;
}

/**
 * Example execution result
 */
export interface ExampleResult {
  success: boolean;
  duration: number;
  error?: Error;
  response?: OpenAIResponse;
}

/**
 * Test case for examples
 */
export interface TestCase {
  name: string;
  request: OpenAIRequest;
  expectedOutputPattern?: RegExp;
  shouldFail?: boolean;
}
