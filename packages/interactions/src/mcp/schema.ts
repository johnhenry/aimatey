/**
 * A validator for the JSON Schema subset this module generates.
 *
 * It exists so that input from an MCP caller is checked against the very
 * schema the tool advertises, without a schema library. It is not a general
 * JSON Schema implementation: a keyword outside {@link JsonSchema} is
 * ignored, so only use it on schemas built here.
 *
 * @module
 */

import type { JsonSchema, JsonSchemaType } from './types.js';

/** One way a value fails its schema. Holds no part of the value itself. */
export interface SchemaIssue {
  /** JSON Pointer to the failing value (`""` for the root). */
  readonly path: string;
  /** The keyword that failed: `type`, `enum`, `required`, ... */
  readonly keyword: string;
}

function typeOf(value: unknown): JsonSchemaType | 'undefined' {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'number':
      return Number.isFinite(value) ? 'number' : 'undefined';
    case 'object': {
      const proto: unknown = Object.getPrototypeOf(value);
      return proto === Object.prototype || proto === null ? 'object' : 'undefined';
    }
    default:
      return 'undefined';
  }
}

function matchesType(value: unknown, wanted: JsonSchemaType): boolean {
  const actual = typeOf(value);
  if (wanted === 'integer') {
    return actual === 'number' && Number.isInteger(value);
  }
  return actual === wanted;
}

function pointer(path: string, key: string | number): string {
  return `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

/** Most issues one check reports. A caller's input must not make the answer larger than the input. */
const MAX_SCHEMA_ISSUES = 20;

function check(schema: JsonSchema, value: unknown, path: string, issues: SchemaIssue[]): void {
  if (issues.length >= MAX_SCHEMA_ISSUES) {
    return;
  }
  if (schema.type !== undefined) {
    const wanted = typeof schema.type === 'string' ? [schema.type] : schema.type;
    if (!wanted.some((type) => matchesType(value, type))) {
      issues.push({ path, keyword: 'type' });
      return;
    }
  }
  if (schema.enum !== undefined && !schema.enum.includes(value as string)) {
    issues.push({ path, keyword: 'enum' });
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ path, keyword: 'minLength' });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push({ path, keyword: 'maxLength' });
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      issues.push({ path, keyword: 'pattern' });
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ path, keyword: 'minimum' });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ path, keyword: 'maximum' });
    }
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ path, keyword: 'maxItems' });
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => check(schema.items!, item, pointer(path, index), issues));
    }
    return;
  }
  if (typeOf(value) !== 'object') {
    return;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
    issues.push({ path, keyword: 'maxProperties' });
    // No point in looking at every key of an object that is already too big.
    return;
  }
  for (const name of schema.required ?? []) {
    if (!Object.hasOwn(record, name) || record[name] === undefined) {
      issues.push({ path: pointer(path, name), keyword: 'required' });
    }
  }
  const properties = schema.properties ?? {};
  const names = schema.propertyNames ? new RegExp(schema.propertyNames.pattern) : undefined;
  for (const key of keys) {
    if (issues.length >= MAX_SCHEMA_ISSUES) {
      return;
    }
    const item = record[key];
    if (item === undefined) {
      continue;
    }
    // The pointer to an undeclared key would repeat caller-chosen text, so
    // it points at the object that holds the key instead.
    if (names && !names.test(key)) {
      issues.push({ path, keyword: 'propertyNames' });
      continue;
    }
    const declared = Object.hasOwn(properties, key) ? properties[key] : undefined;
    if (declared) {
      check(declared, item, pointer(path, key), issues);
    } else if (schema.additionalProperties === false) {
      issues.push({ path, keyword: 'additionalProperties' });
    } else if (typeof schema.additionalProperties === 'object') {
      check(schema.additionalProperties, item, names ? pointer(path, key) : path, issues);
    }
  }
}

/**
 * Check `value` against `schema`. Returns what is wrong (empty when the
 * value fits). The issues name keywords and positions only; nothing the
 * caller sent is copied into them, except property names that the schema
 * itself declares or that passed its `propertyNames` pattern.
 */
export function validateSchema(schema: JsonSchema, value: unknown): readonly SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  check(schema, value, '', issues);
  return issues;
}
