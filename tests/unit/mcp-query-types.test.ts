/**
 * Compile-time contract between @johnhenry/aimatey-mcp and @johnhenry/mcp-query (#302).
 *
 * `McpClientLike` is structural and aimatey-mcp never imports an MCP client,
 * so nothing in `npm run typecheck` notices when the real `MCPClient` stops
 * fitting it. These fixtures run the TypeScript compiler over:
 *
 * - an `MCPClient` used as a `McpClientLike` with no cast, and
 * - the "Quick start" example in packages/mcp/readme.md, verbatim.
 *
 * Types are erased at runtime, so the runtime half is separate:
 * tests/integration/mcp-query-e2e.test.ts.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import ts from 'typescript';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Mirrors tsconfig.json. `paths` point the workspace packages at their `src`
 * (as vitest.config.ts does), so the fixtures check the current source, not
 * the last build. `@johnhenry/mcp-query` and the MCP SDK resolve from
 * node_modules, as they would for a user.
 */
const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  lib: ['lib.es2022.d.ts'],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  noUncheckedIndexedAccess: true,
  esModuleInterop: true,
  allowSyntheticDefaultImports: true,
  skipLibCheck: true,
  noEmit: true,
  types: ['node'],
  baseUrl: REPO_ROOT,
  paths: {
    '@johnhenry/aimatey-types': ['packages/aimatey-types/src/index.ts'],
    '@johnhenry/aimatey-errors': ['packages/aimatey-errors/src/index.ts'],
    '@johnhenry/aimatey-utils': ['packages/aimatey-utils/src/index.ts'],
    '@johnhenry/aimatey-core': ['packages/aimatey-core/src/index.ts'],
    '@johnhenry/aimatey-frontend': ['packages/frontend/src/index.ts'],
    '@johnhenry/aimatey-backend': ['packages/backend/src/index.ts'],
    '@johnhenry/aimatey-mcp': ['packages/mcp/src/index.ts'],
  },
};

interface Fixture {
  readonly name: string;
  readonly source: string;
}

/** Type-check virtual files in one program; return each fixture's diagnostics. */
function checkFixtures(fixtures: readonly Fixture[]): Map<string, string[]> {
  const virtual = new Map<string, string>();
  for (const fixture of fixtures) {
    virtual.set(path.join(REPO_ROOT, fixture.name), fixture.source);
  }

  const host = ts.createCompilerHost(COMPILER_OPTIONS, true);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);

  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const source = virtual.get(path.resolve(fileName));
    if (source !== undefined) {
      return ts.createSourceFile(fileName, source, languageVersion, true);
    }
    return originalGetSourceFile(fileName, languageVersion, onError, shouldCreate);
  };
  host.fileExists = (fileName) =>
    virtual.has(path.resolve(fileName)) || originalFileExists(fileName);
  host.readFile = (fileName) => virtual.get(path.resolve(fileName)) ?? originalReadFile(fileName);

  const program = ts.createProgram([...virtual.keys()], COMPILER_OPTIONS, host);

  const byFixture = new Map<string, string[]>(fixtures.map((fixture) => [fixture.name, []]));
  const diagnostics = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  for (const diagnostic of diagnostics) {
    const fileName = diagnostic.file?.fileName;
    if (!fileName) continue;
    byFixture
      .get(path.relative(REPO_ROOT, path.resolve(fileName)))
      ?.push(
        `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`
      );
  }
  return byFixture;
}

/** The first ```typescript block under a readme heading. */
function readmeExample(heading: string): string {
  const readme = readFileSync(path.join(REPO_ROOT, 'packages/mcp/readme.md'), 'utf8');
  const section = readme.slice(readme.indexOf(`## ${heading}\n`));
  const match = /```typescript\n([\s\S]*?)\n```/.exec(section);
  if (readme.indexOf(`## ${heading}\n`) === -1 || !match?.[1]) {
    throw new Error(`packages/mcp/readme.md has no typescript example under "## ${heading}"`);
  }
  return match[1];
}

const ASSIGNABLE = '__fixture_mcp_query_is_mcp_client_like.ts';
const NOT_VACUOUS = '__fixture_mcp_query_types_are_resolved.ts';
const QUICK_START = '__fixture_mcp_readme_quick_start.ts';

describe('an mcp-query MCPClient is a McpClientLike', () => {
  let results: Map<string, string[]>;
  let quickStart: string;

  beforeAll(() => {
    quickStart = readmeExample('Quick start');
    results = checkFixtures([
      {
        name: ASSIGNABLE,
        source: `
          import { MCPClient } from '@johnhenry/mcp-query';
          import { mcpToolsToDefinitions, runMcpTools } from '@johnhenry/aimatey-mcp';
          import type { McpClientLike, McpTaskHandleLike } from '@johnhenry/aimatey-mcp';
          import type { RunToolsOptions, RunToolsResult } from '@johnhenry/aimatey-types';

          declare const client: MCPClient;
          declare const runTools: (options: RunToolsOptions) => Promise<RunToolsResult>;

          // The whole client, and each member by itself, with no cast
          export const like: McpClientLike = client;
          export const listTools: McpClientLike['listTools'] = client.listTools;
          export const callTool: McpClientLike['callTool'] = client.callTool;
          export const callToolTask: NonNullable<McpClientLike['callToolTask']> = client.callToolTask;
          export const handle: Promise<McpTaskHandleLike> = client.callToolTask('t', {});

          // ...and as the argument the two entry points take
          export const definitions = mcpToolsToDefinitions(client, { server: 'a', preferTasks: true });
          export const run = runMcpTools(runTools, { client, server: 'a', prompt: 'hi' });
        `,
      },
      {
        // If '@johnhenry/mcp-query' ever resolved to \`any\`, everything above
        // would pass for the wrong reason. These must stay errors.
        name: NOT_VACUOUS,
        source: `
          import { MCPClient } from '@johnhenry/mcp-query';
          import type { McpClientLike } from '@johnhenry/aimatey-mcp';

          declare const client: MCPClient;

          // @ts-expect-error listTools returns tools, not strings
          export const names: string[] = client.listTools('a');
          // @ts-expect-error not a method of MCPClient
          client.definitelyNotAMethod();
          // @ts-expect-error a client with no callTool is not a McpClientLike
          export const partial: McpClientLike = { listTools: client.listTools };
        `,
      },
      { name: QUICK_START, source: quickStart },
    ]);
  }, 120_000);

  it('type-checks as a McpClientLike with no cast', () => {
    expect(results.get(ASSIGNABLE)).toEqual([]);
  });

  it('is checked against real mcp-query types, not any', () => {
    expect(results.get(NOT_VACUOUS)).toEqual([]);
  });

  it('the readme Quick start compiles as written', () => {
    expect(quickStart).toContain("from '@johnhenry/mcp-query'");
    expect(quickStart).not.toMatch(/\bdeclare\b|\bas (any|unknown|never)\b|@ts-/);
    expect(results.get(QUICK_START)).toEqual([]);
  });
});
