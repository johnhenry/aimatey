/**
 * Filler tools for the large tool set of arms L and O (#246): what a model has
 * to look past to find the tools its task needs. None of them can answer a
 * task, and none shares a subject with one.
 *
 * @module
 */

import type { ToolDefinition } from '@johnhenry/aimatey-types';
import type { TaskInstance } from './tasks.js';

const SERVICES = [
  'calendar', 'dns', 'email', 'files', 'git', 'hr', 'inventory', 'jobs', 'kv', 'logs',
  'maps', 'notes', 'queue', 'reports', 'tickets', 'backups', 'certificates', 'surveys', 'webhooks', 'printers',
];
const ACTIONS = [
  ['list', 'List the entries of'], ['get', 'Fetch one entry of'], ['create', 'Create an entry in'],
  ['update', 'Change an entry of'], ['delete', 'Remove an entry of'], ['archive', 'Archive an entry of'],
  ['restore', 'Restore an archived entry of'], ['export', 'Export all of'], ['count', 'Count the entries of'],
  ['watch', 'Subscribe to changes in'],
] as const;

/** Largest tool set: 20 services x 10 actions. */
export const MAX_TOOL_COUNT = SERVICES.length * ACTIONS.length;

/**
 * `instance`'s tools among fillers, `count` tools in total. The order is
 * shuffled with `seed`, so a task tool is not always in the same place, and is
 * the same for the same seed. Calls to fillers are logged with the others.
 */
export function withFillers(instance: TaskInstance, count: number, seed: number): Record<string, ToolDefinition> {
  const entries = Object.entries(instance.tools);
  for (const [action, text] of ACTIONS) {
    for (const service of SERVICES) {
      if (entries.length >= count) {
        break;
      }
      const name = `${service}_${action}`;
      entries.push([
        name,
        {
          description: `${text} the ${service} service`,
          parameters: {
            type: 'object',
            properties: { id: { type: 'string', description: `An id in the ${service} service` } },
            required: ['id'],
          },
          outputSchema: { type: 'object', properties: { found: { type: 'boolean' } }, required: ['found'] },
          execute: (input: Record<string, unknown>) => {
            instance.calls.push({ name, input });
            return { found: false };
          },
        } as ToolDefinition,
      ]);
    }
  }
  // Fisher-Yates with a small LCG; its high bits, because the low ones repeat quickly.
  let s = seed;
  for (let i = entries.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = Math.floor((s / 2 ** 32) * (i + 1));
    [entries[i], entries[j]] = [entries[j], entries[i]];
  }
  return Object.fromEntries(entries);
}
