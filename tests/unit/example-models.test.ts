/** The demo and the examples are there to be run, so they may not name a model that is gone. */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { CATALOG } from '@johnhenry/aimatey-models';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = ['demo', 'examples', 'packages/aimatey-docs/examples', 'EXAMPLES.md'];
/** Its service is gone as a whole, and the adapter is deprecated. */
const SKIP = /node_modules|basic\/github-models\.ts/;

const files = SOURCES.flatMap((source) =>
  /\.md$/.test(source)
    ? [source]
    : readdirSync(join(ROOT, source), { recursive: true, encoding: 'utf8' })
        .map((file) => `${source}/${file}`)
        .filter((file) => /\.(md|m?js|tsx?)$/.test(file) && !SKIP.test(file))
);

const retired = new Set(
  Object.values(CATALOG.providers).flatMap(({ models }) =>
    Object.entries(models).flatMap(([id, { status }]) => (status === 'retired' ? [id] : []))
  )
);
/** Retired before the catalog began. */
const OLDER =
  /^(?:claude-[123]|claude-instant|gemini-(?:pro|1\.)|mistral-tiny|gpt-3\.5|gpt-4(?:-turbo.*)?$)/;

it('the demo and the examples name no retired model (#638)', () => {
  expect(files.length).toBeGreaterThan(50);
  const found = files.flatMap((file) =>
    readFileSync(join(ROOT, file), 'utf8')
      .split('\n')
      .flatMap((line, i) =>
        // One example translates a retired name. The string after `model:`, `"model":`, `defaultModel:` or `targetModel:`
        [...(/retired name/.test(line) ? '' : line).matchAll(/model"?: ?["']([\w@/.:-]+)["']/gi)]
          .map(([, id]) => id!)
          .filter((id) => retired.has(id) || OLDER.test(id))
          .map((id) => `${file}:${i + 1}: ${id}`)
      )
  );
  expect(found).toEqual([]);
});
