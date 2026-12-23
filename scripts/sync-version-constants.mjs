// Writes each package's version into the source constant that reports it.
// Runs after `changeset version` (see the `version-packages` script).
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const { version } = JSON.parse(
  readFileSync(new URL('packages/aimatey/package.json', root), 'utf8')
);
const source = new URL('packages/aimatey/src/index.ts', root);
const pattern = /export const VERSION: string = '[^']*';/;
const text = readFileSync(source, 'utf8');
if (!pattern.test(text)) {
  throw new Error('VERSION constant not found in packages/aimatey/src/index.ts');
}
writeFileSync(source, text.replace(pattern, `export const VERSION: string = '${version}';`));
