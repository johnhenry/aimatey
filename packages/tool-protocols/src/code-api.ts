/**
 * Prompt-side helpers for the `code` protocol: turn tool JSON schemas into a
 * TypeScript-style `declare const tools` block.
 *
 * @module
 */

import type { ToolDefinition } from '@johnhenry/aimatey-types';

type Schema = Record<string, unknown>;

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** How code reaches a tool: `tools.add`, `tools["get-x"]`. */
export function toolAccess(name: string): string {
  return IDENTIFIER.test(name) ? `tools.${name}` : `tools[${JSON.stringify(name)}]`;
}

const isObject = (v: unknown): v is Schema => typeof v === 'object' && v !== null;

function literal(value: unknown): string {
  return typeof value === 'string'
    ? `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    : (JSON.stringify(value) ?? 'unknown');
}

function comment(text: string, indent: string): string {
  const clean = text
    .replace(/\*\//g, '* /')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
  return `${indent}/** ${clean} */\n`;
}

/** Render one JSON-schema node as a TypeScript type expression. */
export function schemaToTs(schema: unknown, indent = '', depth = 0): string {
  if (!isObject(schema) || depth > 8) {
    return 'unknown';
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(literal).join(' | ') || 'never';
  }
  if ('const' in schema) {
    return literal(schema.const);
  }
  for (const key of ['anyOf', 'oneOf']) {
    const branches = schema[key];
    if (Array.isArray(branches) && branches.length > 0) {
      return branches.map((b) => schemaToTs(b, indent, depth + 1)).join(' | ');
    }
  }
  const type = schema.type;
  if (Array.isArray(type)) {
    return type.map((t) => schemaToTs({ ...schema, type: t }, indent, depth + 1)).join(' | ');
  }
  switch (type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      const item = schemaToTs(schema.items, indent, depth + 1);
      return /[|&]/.test(item) ? `(${item})[]` : `${item}[]`;
    }
    case 'object':
    case undefined: {
      const props = schema.properties;
      if (!isObject(props)) {
        return type === 'object' ? 'Record<string, unknown>' : 'unknown';
      }
      const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
      const names = Object.keys(props);
      if (names.length === 0) {
        return '{}';
      }
      const inner = `${indent}  `;
      const lines = names.map((name) => {
        const prop = props[name];
        const doc =
          isObject(prop) && typeof prop.description === 'string'
            ? comment(prop.description, inner)
            : '';
        const key = IDENTIFIER.test(name) ? name : JSON.stringify(name);
        return `${doc}${inner}${key}${required.has(name) ? '' : '?'}: ${schemaToTs(prop, inner, depth + 1)};`;
      });
      return `{\n${lines.join('\n')}\n${indent}}`;
    }
    default:
      return 'unknown';
  }
}

/**
 * Generate the `declare const tools: { ... }` block shown to the model.
 * Results are typed from a tool's `outputSchema` when it has one, else `unknown`.
 */
export function generateToolsInterface(tools: Readonly<Record<string, ToolDefinition>>): string {
  const entries = Object.entries(tools).map(([name, def]) => toolSignature(name, def));
  return `declare const tools: {\n${entries.join('\n')}\n};\ndeclare function final(answer: unknown): void;`;
}

/**
 * One tool as it appears inside the `declare const tools` block: its JSDoc
 * description (when it has one) and its typed method signature.
 */
export function toolSignature(name: string, def: ToolDefinition): string {
  const doc = def.description ? comment(def.description, '  ') : '';
  const params = schemaToTs(def.parameters, '  ');
  const optional = params === '{}' || !(def.parameters as Schema | undefined)?.required;
  const key = IDENTIFIER.test(name) ? name : JSON.stringify(name);
  const output = def.outputSchema ? schemaToTs(def.outputSchema, '  ') : 'unknown';
  return `${doc}  ${key}(input${optional ? '?' : ''}: ${params}): Promise<${output}>;`;
}

/** What `tools.search` and `tools.describe` return for one tool. */
export interface ToolSearchHit {
  name: string;
  description: string;
  /** The typed signature, as {@link toolSignature} renders it. */
  signature: string;
}

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];

/** Default and largest number of hits one `tools.search` call returns. */
export const TOOL_SEARCH_DEFAULT_LIMIT = 8;
export const TOOL_SEARCH_MAX_LIMIT = 25;

/**
 * Keyword search over tool names and descriptions. Each query word scores 3
 * for a word of the name, 1 for a word of the description (a prefix of at
 * least three letters counts, so "invoice" finds "invoices"); a query that is
 * the exact tool name always comes first. Ties keep the order of `tools`.
 * Returns at most `limit` hits (default 8, capped at 25), best first, and
 * none for a query without letters or digits.
 */
export function searchTools(
  tools: Readonly<Record<string, ToolDefinition>>,
  query: string,
  limit: number = TOOL_SEARCH_DEFAULT_LIMIT
): ToolSearchHit[] {
  const terms = [...new Set(words(query))];
  if (terms.length === 0) {
    return [];
  }
  const max = Math.min(
    TOOL_SEARCH_MAX_LIMIT,
    Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : TOOL_SEARCH_DEFAULT_LIMIT)
  );
  const hit = (word: string, term: string): boolean =>
    word === term ||
    (term.length >= 3 && word.startsWith(term)) ||
    (word.length >= 3 && term.startsWith(word));
  const scored: { name: string; def: ToolDefinition; score: number; order: number }[] = [];
  let order = 0;
  for (const [name, def] of Object.entries(tools)) {
    const nameWords = words(name);
    const descWords = words(def.description ?? '');
    let score = name === query.trim() ? 1000 : 0;
    for (const term of terms) {
      if (nameWords.some((w) => hit(w, term))) {
        score += 3;
      } else if (descWords.some((w) => hit(w, term))) {
        score += 1;
      }
    }
    if (score > 0) {
      scored.push({ name, def, score, order: order++ });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, max).map(({ name, def }) => describeTool(name, def));
}

/** The {@link ToolSearchHit} for one tool. */
export function describeTool(name: string, def: ToolDefinition): ToolSearchHit {
  return { name, description: def.description ?? '', signature: toolSignature(name, def).trim() };
}

/**
 * The system prompt for on-demand mode ({@link CodeProtocolOptions.onDemandThreshold}):
 * the same rules as {@link buildCodePrompt}, but instead of every tool it
 * declares only `tools.search` and `tools.describe`, and the worked example
 * starts with a search. Its length does not depend on the number of tools.
 * When a tool name is not a JavaScript identifier (MCP names often have dots
 * or hyphens), one more rule shows how to call it.
 */
export function buildOnDemandCodePrompt(tools: Readonly<Record<string, ToolDefinition>>): string {
  const quotedNames = Object.keys(tools).some((name) => !IDENTIFIER.test(name));
  return [
    'You act by writing JavaScript. To use tools, reply with exactly ONE fenced code block. To answer, reply with plain text and no code block.',
    '',
    `There are ${Object.keys(tools).length} tools, too many to list here. Find the tool you need with tools.search before you call it.`,
    '',
    'Example. The user asks: "How warm is it in Paris?"',
    'Your first reply is only this:',
    '```js',
    "console.log(await tools.search('weather'));",
    '```',
    'You then receive: Output: [{"name":"get_weather","description":"Current weather for a city","signature":"get_weather(input: { city: string }): Promise<{ celsius: number }>;"}]',
    'Your next reply calls the tool you found:',
    '```js',
    "console.log(await tools.get_weather({ city: 'Paris' }));",
    '```',
    'You then receive: Output: {"celsius":18}',
    'Your NEXT reply, now that you have seen the result, is plain text with no code block:',
    'It is 18 degrees Celsius in Paris.',
    '',
    'Rules:',
    '- Plain JavaScript only: no imports, no require, and no fetch, timers (setTimeout) or process in the sandbox.',
    '- Never guess a tool name or its arguments. Search first, read the signature, then call the tool in your NEXT reply.',
    '- Call tools as `await tools.name({...})`. Arguments and results are JSON. Use Promise.all for independent calls.',
    ...(quotedNames
      ? [
          '- A signature that starts with a name in quotes, such as `"mail.send-now"(input: ...)`, is called with brackets: `await tools["mail.send-now"]({...})`.',
        ]
      : []),
    '- Never call final() in the same snippet as a tool call whose result you have not seen. console.log the results first, then finish in your NEXT reply.',
    '- final(answer) is optional sugar: its argument is the answer text itself, never a call written inside prose. Plain text is the normal way to answer.',
    '- A tool call can throw (denied, invalid arguments, tool failure); the error comes back to you, so read it and retry if you can.',
    '- You get the printed output and the value you `return` in the next message. Nothing persists between snippets.',
    '',
    'Available now:',
    '',
    '```ts',
    'type ToolInfo = { name: string; description: string; signature: string };',
    'declare const tools: {',
    `  /** Find tools by keywords in their name or description. Best matches first, ${TOOL_SEARCH_DEFAULT_LIMIT} unless you pass a limit (at most ${TOOL_SEARCH_MAX_LIMIT}). */`,
    '  search(query: string | { query: string; limit?: number }): Promise<ToolInfo[]>;',
    '  /** The description and signature of one tool, by its exact name. */',
    '  describe(name: string): Promise<ToolInfo>;',
    '  /** Every tool that search returns is called as tools.<name>(input). */',
    '  [name: string]: (input?: any) => Promise<unknown>;',
    '};',
    'declare function final(answer: unknown): void;',
    '```',
  ].join('\n');
}

/**
 * The system prompt that teaches a model the `code` protocol (v2): a worked
 * two-step example, "log first, finish next turn", and read result types from
 * the interface. Kept short for small models.
 */
export function buildCodePrompt(tools: Readonly<Record<string, ToolDefinition>>): string {
  return [
    'You act by writing JavaScript. To use tools, reply with exactly ONE fenced code block. To answer, reply with plain text and no code block.',
    '',
    'Example. The user asks: "How warm is it in Paris?"',
    'Your first reply is only this:',
    '```js',
    "const r = await tools.get_weather({ city: 'Paris' });",
    'console.log(r);',
    '```',
    'You then receive: Output: {"city":"Paris","celsius":18}',
    'Your NEXT reply, now that you have seen the result, is plain text with no code block:',
    'It is 18 degrees Celsius in Paris.',
    '',
    'Rules:',
    '- Plain JavaScript only: no imports, no require, and no fetch, timers (setTimeout) or process in the sandbox.',
    '- Call tools as `await tools.name({...})`. Arguments and results are JSON. Use Promise.all for independent calls.',
    '- Read each result type in the interface below. Do not guess the shape of a result.',
    '- Never call final() in the same snippet as a tool call whose result you have not seen. console.log the results first, then finish in your NEXT reply.',
    '- final(answer) is optional sugar: its argument is the answer text itself, never a call written inside prose. Plain text is the normal way to answer.',
    '- A tool call can throw (denied, invalid arguments, tool failure); the error comes back to you, so read it and retry if you can.',
    '- You get the printed output and the value you `return` in the next message. Nothing persists between snippets.',
    '',
    'Available tools:',
    '',
    '```ts',
    generateToolsInterface(tools),
    '```',
  ].join('\n');
}

/**
 * The first (v1) system prompt, kept only so the benchmark ablation can
 * reproduce it. Not part of the supported API.
 *
 * @internal
 */
export function buildLegacyCodePrompt(tools: Readonly<Record<string, ToolDefinition>>): string {
  return [
    'You act by writing JavaScript. To use tools, reply with exactly ONE fenced code block:',
    '',
    '```js',
    'const r = await tools.name({ arg: 1 });',
    'console.log(r);',
    '```',
    '',
    'Rules:',
    '- Plain JavaScript only: no imports, no require, and no fetch, timers (setTimeout) or process in the sandbox.',
    '- Call tools as `await tools.name({...})`. Arguments and results are JSON. Use Promise.all for independent calls.',
    '- A tool call can throw (denied, invalid arguments, tool failure); use try/catch if you can recover.',
    '- Use console.log to show what you need to see; you will get the printed output and the value you `return` in the next message. Nothing persists between snippets.',
    '- To finish, call `final(answer)` inside the code, or reply with NO code block: that text is your final answer.',
    '',
    'Available tools:',
    '',
    '```ts',
    generateToolsInterface(tools),
    '```',
  ].join('\n');
}
