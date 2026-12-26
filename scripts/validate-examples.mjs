#!/usr/bin/env node
/**
 * Check that everything the examples import from the aimatey packages exists.
 *
 * Uses the TypeScript compiler on the BUILT packages (`npm run build` first), so
 * it sees what a user of the packages sees: subpaths, names and types. It does not
 * type check the examples otherwise, and it leaves other packages alone, because
 * many of them are not installed here.
 */

import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORIES = ['examples', 'packages/aimatey-docs/examples'];
const SOURCE = /\.(ts|tsx|mts|js|jsx|mjs)$/;

/** Errors about an import that does not exist, and none about the rest of the code. */
const MISSING_MODULE = new Set([
  2307, // Cannot find module
  2792, // Cannot find module, with a hint about moduleResolution
  7016, // No declaration file for the module
]);
const MISSING_NAME = new Set([
  1192, // No default export
  2305, // No exported member
  2459, // Declared, but not exported
  2460, // Exported under another name
  2613, // No default export, with a hint
  2614, // No exported member, with a hint
  2694, // Namespace has no exported member (`import('x').Y` as a type)
  2724, // No exported member, with a similar name
]);

/** The import, export or `import()` around a position. */
function specifierAt(file, position) {
  let found;
  const visit = (node) => {
    if (position < node.getFullStart() || position >= node.getEnd()) {
      return;
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      found = node.moduleSpecifier?.text;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      found = node.arguments[0]?.text;
    } else if (ts.isImportTypeNode(node)) {
      found = node.argument.literal?.text;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const files = DIRECTORIES.flatMap((directory) =>
  readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && SOURCE.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.includes('node_modules'))
);

const program = ts.createProgram(files, {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  allowImportingTsExtensions: true,
  allowJs: true,
  checkJs: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
});

const problems = [];
let imports = 0;
for (const path of files) {
  const file = program.getSourceFile(path);
  imports += file.imports?.filter(({ text }) => text.startsWith('@johnhenry/')).length ?? 0;
  for (const { code, start, messageText } of program.getSemanticDiagnostics(file)) {
    if (!MISSING_MODULE.has(code) && !MISSING_NAME.has(code)) {
      continue;
    }
    const specifier = specifierAt(file, start) ?? '';
    if (!specifier.startsWith('@johnhenry/') && !specifier.startsWith('.')) {
      continue;
    }
    const { line } = file.getLineAndCharacterOfPosition(start);
    const text = ts.flattenDiagnosticMessageText(messageText, ' ').replaceAll(`${ROOT}/`, '');
    problems.push(`${relative(ROOT, path)}:${line + 1}: ${text}`);
  }
}

if (imports === 0) {
  problems.push('Found no import of an aimatey package, so this check does not work any more.');
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s). Are the packages built? (npm run build)`);
  process.exit(1);
}
console.log(`${files.length} examples, ${imports} imports of aimatey packages: all exist.`);
