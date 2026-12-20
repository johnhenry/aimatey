/**
 * Package layering tests
 *
 * Guards the monorepo dependency layering:
 *   types → errors/utils → frontend/backend/core → everything else
 *
 * Frontend adapters translate client formats to IR and must be usable
 * without any backend adapter installed.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PACKAGES_DIR = join(__dirname, '..', '..', 'packages');

function dependenciesOf(packageDir: string): Record<string, string> {
  const pkg = JSON.parse(
    readFileSync(join(PACKAGES_DIR, packageDir, 'package.json'), 'utf-8')
  ) as { dependencies?: Record<string, string> };
  return pkg.dependencies ?? {};
}

describe('package layering', () => {
  it('aimatey-frontend does not depend on aimatey-backend', () => {
    expect(dependenciesOf('frontend')).not.toHaveProperty('@johnhenry/aimatey-backend');
  });

  it('aimatey-utils does not depend on core, frontend, or backend', () => {
    const deps = dependenciesOf('aimatey-utils');
    expect(deps).not.toHaveProperty('@johnhenry/aimatey-core');
    expect(deps).not.toHaveProperty('@johnhenry/aimatey-frontend');
    expect(deps).not.toHaveProperty('@johnhenry/aimatey-backend');
  });

  it('aimatey-types has no internal runtime dependencies', () => {
    const deps = dependenciesOf('aimatey-types');
    expect(Object.keys(deps).filter((d) => d.startsWith('@johnhenry/aimatey'))).toEqual([]);
  });

  it('aimatey-mcp depends only on aimatey-types (no core, no MCP SDK)', () => {
    const deps = dependenciesOf('mcp');
    expect(Object.keys(deps)).toEqual(['@johnhenry/aimatey-types']);
  });

  it('aimatey-interactions has no runtime dependencies (deterministic core, no model code)', () => {
    expect(Object.keys(dependenciesOf('interactions'))).toEqual([]);
  });

  it('aimatey-simulation depends only on aimatey-interactions (the turn is injected, no model code)', () => {
    expect(Object.keys(dependenciesOf('simulation'))).toEqual(['@johnhenry/aimatey-interactions']);
  });
});
