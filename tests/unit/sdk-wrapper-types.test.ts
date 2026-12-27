/**
 * `OpenAI` and `Anthropic` type check with and without `new`, in strict mode (#438).
 *
 * The compiler runs here because `npm run typecheck` does not see the tests, and
 * vitest removes the types without looking at them.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = (name: string, entry = 'index'): string[] => [`packages/${name}/src/${entry}.ts`];
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  types: ['node'],
  baseUrl: root,
  paths: {
    '@johnhenry/aimatey-types': source('aimatey-types'),
    '@johnhenry/aimatey-errors': source('aimatey-errors'),
    '@johnhenry/aimatey-utils': source('aimatey-utils'),
    '@johnhenry/aimatey-frontend': source('frontend'),
    '@johnhenry/aimatey-wrapper': source('wrapper'),
    '@johnhenry/aimatey-wrapper/openai': source('wrapper', 'openai-sdk'),
    '@johnhenry/aimatey-wrapper/anthropic': source('wrapper', 'anthropic-sdk'),
  },
};

/** The errors of a file with this text, as if it was in the root of the repo. */
function errorsIn(text: string): string[] {
  const file = path.join(root, '__sdk_wrapper_types.ts');
  const host = ts.createCompilerHost(options, true);
  const { getSourceFile, fileExists } = host;
  host.fileExists = (name) => name === file || fileExists(name);
  host.getSourceFile = (name, ...rest) =>
    name === file ? ts.createSourceFile(name, text, rest[0], true) : getSourceFile(name, ...rest);
  return ts
    .getPreEmitDiagnostics(ts.createProgram([file], options, host))
    .map((d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
}

const cases = (['', '/sdk'] as const).flatMap((from) => [
  { name: 'OpenAI', from: from && '/openai', member: 'chat' },
  { name: 'Anthropic', from: from && '/anthropic', member: 'messages' },
]);

it.each(cases)(
  '$name of aimatey-wrapper$from is callable and constructable',
  (c) => {
    expect(
      errorsIn(`
      import { ${c.name}, ${c.name}Client } from '@johnhenry/aimatey-wrapper${c.from}';
      import type { BackendAdapter } from '@johnhenry/aimatey-types';

      declare const backend: BackendAdapter;
      type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
        ? true
        : false;

      const built = new ${c.name}({ backend, streamMode: 'delta' });
      const called = ${c.name}(backend, { streamMode: 'delta' });
      // Not \`any\`, which would accept everything.
      export const same: [Same<typeof built, ${c.name}Client>, Same<typeof called, ${c.name}Client>] = [
        true,
        true,
      ];
      export const member = [built.${c.member}, new ${c.name}(backend).${c.member}, ${c.name}({ backend }).${c.member}];

      // @ts-expect-error a backend is needed
      new ${c.name}({});
      // @ts-expect-error a backend is needed
      ${c.name}();
      // @ts-expect-error no such member
      built.nothing;
    `)
    ).toEqual([]);
  },
  60_000
);
