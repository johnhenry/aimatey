/**
 * The MCP code samples in the docs compile.
 *
 * `docs-api-accuracy.test.ts` checks that documented names exist. This goes
 * one step further for the MCP sections of the interactions readme, the
 * package page and the bounded-interactions guide: the `typescript` blocks
 * of each section, joined in order, are type-checked as one module against
 * the package sources and the real `@modelcontextprotocol/server` and
 * `/client` types (root devDependencies).
 *
 * One kind of block is left out: a block that imports `@modelcontextprotocol/sdk`
 * (the v1 SDK), which is not installed here. What that block does is covered
 * structurally by "registers by request schema" in `interactions-mcp.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { runVillageMcp } from '../../examples/village/mcp';

const ROOT = path.resolve(__dirname, '..', '..');
const DOCS = path.join(ROOT, 'packages', 'aimatey-docs', 'src', 'content', 'docs');

const SECTIONS: Array<{ file: string; heading: string; level: number }> = [
  { file: path.join(ROOT, 'packages', 'interactions', 'readme.md'), heading: 'MCP', level: 2 },
  { file: path.join(DOCS, 'packages', 'interactions.md'), heading: 'MCP', level: 2 },
  {
    file: path.join(DOCS, 'guides', 'bounded-interactions.md'),
    heading: 'Bounded interactions over MCP',
    level: 2,
  },
];

/** The `typescript` blocks under one heading, up to the next heading of the same level. */
function blocksOf(file: string, heading: string, level: number): string[] {
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  const marks = '#'.repeat(level);
  const start = lines.indexOf(`${marks} ${heading}`);
  if (start === -1) {
    throw new Error(`${file}: no "${marks} ${heading}" section`);
  }
  const blocks: string[] = [];
  let block: string[] | null = null;
  for (const line of lines.slice(start + 1)) {
    if (block === null && line.startsWith(`${marks} `)) {
      break;
    }
    if (block === null && /^```(typescript|ts)\s*$/.test(line)) {
      block = [];
    } else if (block !== null && line.startsWith('```')) {
      blocks.push(block.join('\n'));
      block = null;
    } else if (block !== null) {
      block.push(line);
    }
  }
  return blocks;
}

function diagnose(name: string, source: string): string[] {
  const virtual = path.join(ROOT, 'tests', 'unit', `__${name}__.ts`);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2023.d.ts'],
    types: ['node'],
    strict: true,
    noUncheckedIndexedAccess: true,
    skipLibCheck: true,
    noEmit: true,
    baseUrl: ROOT,
    paths: {
      '@johnhenry/aimatey-interactions': ['packages/interactions/src/index.ts'],
      '@johnhenry/aimatey-interactions/*': ['packages/interactions/src/*/index.ts'],
    },
  };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, ...rest) =>
    path.resolve(fileName) === virtual
      ? ts.createSourceFile(fileName, source, languageVersion, true)
      : read(fileName, languageVersion, ...rest);
  const exists = host.fileExists.bind(host);
  host.fileExists = (fileName) => path.resolve(fileName) === virtual || exists(fileName);
  const program = ts.createProgram([virtual], options, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const where =
      diagnostic.file && diagnostic.start !== undefined
        ? `line ${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1}: `
        : '';
    return where + ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  });
}

describe('MCP documentation samples', () => {
  for (const { file, heading, level } of SECTIONS) {
    const name = path.relative(ROOT, file);
    it(`${name}: the samples under "${heading}" type-check`, () => {
      const blocks = blocksOf(file, heading, level);
      expect(blocks.length).toBeGreaterThan(0);
      const checked = blocks.filter((block) => !block.includes("'@modelcontextprotocol/sdk/"));
      // At most the one v1 block is skipped, so nothing else can hide behind it.
      expect(blocks.length - checked.length).toBeLessThanOrEqual(1);
      expect(diagnose(path.basename(file, '.md'), checked.join('\n\n'))).toEqual([]);
    }, 60_000);
  }

  it('examples/village/mcp.ts runs, and its log holds none of the text that was sent', async () => {
    const lines: string[] = [];
    const { engine, log } = await runVillageMcp((line) => lines.push(line));
    expect(lines).toHaveLength(6);
    expect(lines[2]).toMatch(/accepted$/);
    expect(lines[3]).toContain('invalid_input');
    expect(lines[4]).toContain('invalid_input');
    expect(engine.events()).toHaveLength(1);
    expect(log).toBe(engine.serialize());
    expect(log).not.toContain('royal messenger');
  });
});
