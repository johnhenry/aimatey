#!/usr/bin/env node
/**
 * Type check the examples against the BUILT packages (`npm run build` first), so
 * it sees what a user of the packages sees: subpaths, names, options and types.
 *
 * TypeScript examples are checked in full. In JavaScript examples only the
 * imports are checked. Third-party packages that are not installed here are left
 * alone; the aimatey packages, also under an old or unscoped name, are not.
 */

import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORIES =
  process.argv.length > 2 ? process.argv.slice(2) : ['examples', 'packages/aimatey-docs/examples'];
const SOURCE = /\.(ts|tsx|mts|js|jsx|mjs)$/;

/** Our packages, under their present names and under names that never worked or are gone. */
const OURS = /^(@johnhenry\/|aimatey\b|ai[.-]matey\b|\.)/;

/** Errors about a module that is not there. */
const MISSING_MODULE = new Set([
  2307, // Cannot find module
  2792, // Cannot find module, with a hint about moduleResolution
  2882, // Cannot find module or type declarations for `import 'x'`
  7016, // No declaration file for the module
]);
/** Errors about a name that a module does not have. */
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
/** Property does not exist, also with a similar name: a wrong name from `await import()`. */
const MISSING_PROPERTY = new Set([2339, 2551]);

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

/** Whether to report an error. */
function counts(file, { code, start }, text) {
  if (MISSING_MODULE.has(code)) {
    return OURS.test(specifierAt(file, start) ?? '');
  }
  // `Bun` is a global of the runtime, and its types are not installed here.
  if (code === 2868 && text.includes("'Bun'")) {
    return false;
  }
  if (!/\.(js|jsx|mjs)$/.test(file.fileName)) {
    return true;
  }
  return (
    (MISSING_NAME.has(code) && OURS.test(specifierAt(file, start) ?? '')) ||
    (MISSING_PROPERTY.has(code) && text.includes('typeof import('))
  );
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
  noUncheckedSideEffectImports: true,
  skipLibCheck: true,
  strict: true,
  types: ['node'],
});

const checker = program.getTypeChecker();

/**
 * Default imports of aimatey packages that do not exist. TypeScript allows them,
 * because it takes the packages for CommonJS, but they fail in an ES module.
 */
function missingDefaults(file) {
  return file.statements.filter(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      statement.importClause?.name &&
      statement.moduleSpecifier.text.startsWith('@johnhenry/') &&
      checker.getSymbolAtLocation(statement.moduleSpecifier)?.exports?.has('default') === false
  );
}

const problems = [];
let imports = 0;
for (const path of files) {
  const file = program.getSourceFile(path);
  imports += file.imports?.filter(({ text }) => text.startsWith('@johnhenry/')).length ?? 0;
  const report = (position, text) => {
    const { line } = file.getLineAndCharacterOfPosition(position);
    problems.push(`${relative(ROOT, path)}:${line + 1}: ${text.replaceAll(`${ROOT}/`, '')}`);
  };
  for (const statement of missingDefaults(file)) {
    report(statement.getStart(), `${statement.moduleSpecifier.text} has no default export.`);
  }
  const found = [
    ...program.getSyntacticDiagnostics(file).map((diagnostic) => [diagnostic, true]),
    ...program.getSemanticDiagnostics(file).map((diagnostic) => [diagnostic, false]),
  ];
  for (const [diagnostic, always] of found) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
    if (!always && !counts(file, diagnostic, message)) {
      continue;
    }
    report(diagnostic.start, message);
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
console.log(`${files.length} examples, ${imports} imports of aimatey packages: no type errors.`);
