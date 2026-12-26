/**
 * Production Patterns - Enterprise-Ready Setup
 *
 * Demonstrates:
 * - Production-grade configuration
 * - Monitoring and alerting
 * - Security best practices
 * - High availability patterns
 * - Disaster recovery
 *
 * Prerequisites:
 * - Multiple API keys for redundancy
 * - Understanding of production requirements
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/07-advanced-patterns/07-production.ts
 *
 * Expected Output:
 *   Production configuration patterns and best practices.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import {
  createLoggingMiddleware,
  createRetryMiddleware,
  createCachingMiddleware,
} from '@johnhenry/aimatey-middleware';
import { loadAPIKeys } from '../_shared/env-loader.js';
import { displayExampleInfo } from '../_shared/helpers.js';

function main() {
  displayExampleInfo(
    'Production Patterns',
    'Enterprise-ready AI application setup',
    [
      'Multiple API keys for redundancy',
      'Monitoring infrastructure',
      'Security policies'
    ]
  );

  const keys = loadAPIKeys();

  console.log('\n═'.repeat(60));
  console.log('Pattern 1: High-Availability Configuration');
  console.log('═'.repeat(60) + '\n');

  console.log(`
// Production-grade router with multiple backends
const router = new Router({
  defaultBackend: 'anthropic',
  fallbackStrategy: 'sequential',
  healthCheckInterval: 60000, // Check every minute
  enableCircuitBreaker: true,
  circuitBreakerThreshold: 5, // Leave a backend out after 5 failures
  circuitBreakerTimeout: 60000, // Try it again after 1 minute
})
  // Primary: Anthropic (most reliable for your use case)
  .register('anthropic', new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY }))
  // Secondary: OpenAI (fallback)
  .register('openai', new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY }))
  // Tertiary: Local model (disaster recovery)
  .register('ollama', new OllamaBackendAdapter({ baseURL: 'http://localhost:11434' }));

const bridge = new Bridge(new OpenAIFrontendAdapter(), router);
`);

  console.log('═'.repeat(60));
  console.log('Pattern 2: Comprehensive Middleware Stack');
  console.log('═'.repeat(60) + '\n');

  console.log(`
// Production middleware stack, for the bridge of pattern 1

// 1. Logging (outermost - sees everything)
bridge.use(
  createLoggingMiddleware({
    level: 'info',
    sanitize: true, // Replace API keys and tokens with [REDACTED] (the default)
    logger, // An object with debug, info, warn and error, such as pino
  })
);

// 2. Metrics collection
bridge.use(
  createTelemetryMiddleware({
    sink: metricsSink, // Your TelemetrySink, for example for Prometheus
  })
);

// 3. Retry with backoff
bridge.use(
  createRetryMiddleware({
    maxAttempts: 3,
    initialDelay: 1000,
    maxDelay: 10000,
    backoffMultiplier: 2,
    useJitter: true, // Add randomness (the default)
  })
);

// 4. Caching. Pass the user with each request: bridge.chat(request, { principal: userId })
bridge.use(
  createCachingMiddleware({
    storage: redisStorage, // Your CacheStorage, for example for Redis
    ttl: 60 * 60 * 1000, // 1 hour, in milliseconds
  })
);

// 5. Cost tracking
bridge.use(
  createCostTrackingMiddleware({
    dailyThreshold: Number(process.env.DAILY_BUDGET), // In USD
    onThresholdExceeded: (cost, threshold) => sendAlert(\`More than $\${threshold} today\`),
  })
);

// Rate limits belong to the HTTP server: the \`rateLimit\` option of @johnhenry/aimatey-http.
// The circuit breaker belongs to the router: see pattern 1.
`);

  console.log('═'.repeat(60));
  console.log('Pattern 3: Security Configuration');
  console.log('═'.repeat(60) + '\n');

  console.log(`
// Security best practices
import {
  createSecurityMiddleware,
  createValidationMiddleware,
  buildSecurityHeaders,
} from '@johnhenry/aimatey-middleware';
import { CoreHTTPHandler } from '@johnhenry/aimatey-http-core';

// Protect the outgoing request: sanitize content, redact PII, block injection.
bridge.use(
  createSecurityMiddleware({
    redactPII: true,
    sanitizeContent: true,
    promptInjectionAction: 'block',
  })
);

// Size and shape limits live on the validation middleware.
bridge.use(
  createValidationMiddleware({
    maxMessages: 100,
    maxMessageLength: 10000,
    maxTotalTokens: 128000,
    // Reuse an external moderation service for content filtering.
    moderationCallback: async (content) => moderationAPI.check(content),
    blockFlaggedContent: true,
  })
);

// Security headers are HTTP *response* headers - apply them at the HTTP layer.
const handler = new CoreHTTPHandler({
  bridge,
  headers: buildSecurityHeaders({ hsts: 'max-age=31536000; includeSubDomains; preload' }),
});

// Environment variable validation
const requiredEnvVars = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'DATABASE_URL',
  'REDIS_URL',
  'METRICS_ENDPOINT',
];

requiredEnvVars.forEach((varName) => {
  if (!process.env[varName]) {
    throw new Error(\`Missing required env var: \${varName}\`);
  }
});
`);

  console.log('═'.repeat(60));
  console.log('Pattern 4: Monitoring & Alerting');
  console.log('═'.repeat(60) + '\n');

  console.log(`
// Monitoring configuration
import { setupMonitoring } from './monitoring';

setupMonitoring({
  // Error tracking
  errorTracking: {
    provider: 'sentry',
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV,
  },

  // Performance monitoring
  apm: {
    provider: 'newrelic',
    licenseKey: process.env.NEW_RELIC_LICENSE_KEY,
  },

  // Log aggregation
  logging: {
    provider: 'elasticsearch',
    endpoint: process.env.ELASTICSEARCH_URL,
    index: 'ai-matey-logs',
  },

  // Alerts
  alerts: [
    {
      condition: 'errorRate > 0.05', // 5% error rate
      channel: 'pagerduty',
      severity: 'critical',
    },
    {
      condition: 'latencyP95 > 5000', // 5s p95 latency
      channel: 'slack',
      severity: 'warning',
    },
    {
      condition: 'costPerHour > 100', // $100/hour
      channel: 'email',
      severity: 'warning',
    },
  ],
});
`);

  console.log('═'.repeat(60));
  console.log('Pattern 5: Graceful Shutdown');
  console.log('═'.repeat(60) + '\n');

  console.log(`
// Graceful shutdown handler
let isShuttingDown = false;

async function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log('Shutting down gracefully...');

  // Stop accepting new requests
  server.close();

  // Wait for in-flight requests (max 30s)
  await Promise.race([
    waitForInFlightRequests(),
    sleep(30000),
  ]);

  // Flush logs and metrics
  await Promise.all([
    flushLogs(),
    flushMetrics(),
  ]);

  // Close connections
  await Promise.all([
    closeDatabase(),
    closeRedis(),
    closeMonitoring(),
  ]);

  console.log('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
`);

  console.log('\n💡 Production Checklist:\n');
  console.log('   ✓ Multiple backends for redundancy');
  console.log('   ✓ Comprehensive error handling');
  console.log('   ✓ Logging and monitoring');
  console.log('   ✓ Rate limiting and throttling');
  console.log('   ✓ Caching strategy');
  console.log('   ✓ Security hardening');
  console.log('   ✓ Cost tracking and budgets');
  console.log('   ✓ Alerting and on-call');
  console.log('   ✓ Disaster recovery plan');
  console.log('   ✓ Graceful shutdown\n');

  console.log('🎯 SLA Targets:\n');
  console.log('   • Availability: 99.9% (3 nines)');
  console.log('   • Latency p95: <5 seconds');
  console.log('   • Latency p99: <10 seconds');
  console.log('   • Error rate: <1%');
  console.log('   • MTTR: <15 minutes\n');

  console.log('📊 Key Metrics:\n');
  console.log('   • Requests per second');
  console.log('   • Error rate by type');
  console.log('   • Latency percentiles (p50, p95, p99)');
  console.log('   • Cache hit rate');
  console.log('   • Token usage & cost');
  console.log('   • Backend health scores\n');
}

main();
