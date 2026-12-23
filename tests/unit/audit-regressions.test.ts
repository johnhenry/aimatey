/**
 * Small fixes: Bridge config guard, reported versions, and bridge event types.
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { VERSION } from '@johnhenry/aimatey';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { ValidationError } from '@johnhenry/aimatey-errors';

const root = path.resolve(__dirname, '../..');
const versionOf = (pkg: string): string =>
  (
    JSON.parse(readFileSync(path.join(root, 'packages', pkg, 'package.json'), 'utf8')) as {
      version: string;
    }
  ).version;

describe('Bridge config', () => {
  it('rejects an array, which would otherwise be silently ignored', () => {
    const middleware = [async (_c: unknown, next: () => Promise<unknown>) => next()];
    expect(
      () =>
        new Bridge(
          new OpenAIFrontendAdapter(),
          new MockBackendAdapter(),
          middleware as unknown as Record<string, never>
        )
    ).toThrow(ValidationError);
  });
});

describe('reported versions', () => {
  it('umbrella VERSION matches its package.json', () => {
    expect(VERSION).toBe(versionOf('aimatey'));
  });

  // Needs the built CLI (`npm run build`), as CI does before testing.
  it.each(['--version', '--help'])('ai-matey %s reports the package version', (flag) => {
    const output = execFileSync(
      process.execPath,
      [path.join(root, 'packages/cli/dist/esm/main.js'), flag],
      { encoding: 'utf8' }
    );
    expect(output).toContain(versionOf('cli'));
  });
});

describe('BridgeEventData', () => {
  it('lets a listener read request, response and error', () => {
    const fixture = path.join(root, 'tests/unit/__bridge-event-fixture.ts');
    const source = `
      import type { BridgeEventListener } from '../../packages/aimatey-types/src/index.js';
      export const listener: BridgeEventListener = (event) => {
        void event.request?.messages;
        void event.response?.usage?.totalTokens;
        void event.error?.message;
      };
    `;
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    };
    const host = ts.createCompilerHost(options);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (file, version, ...rest) =>
      file === fixture
        ? ts.createSourceFile(file, source, version)
        : getSourceFile(file, version, ...rest);
    const program = ts.createProgram([fixture], options, host);
    const messages = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(messages).toEqual([]);
  }, 60_000);
});
