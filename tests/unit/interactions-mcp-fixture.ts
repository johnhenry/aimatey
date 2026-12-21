/**
 * A two-agent world with one outbound intent, shared by the MCP tests. It
 * is the example in the interactions readme ("MCP calls after a commit").
 */

import {
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
} from '@johnhenry/aimatey-interactions';
import {
  defineMcpResultInteraction,
  type McpIntentSpec,
} from '@johnhenry/aimatey-interactions/mcp';

export function courier() {
  const vocabulary = defineVocabulary({
    roles: ['villager'],
    agents: { ana: { role: 'villager' }, ben: { role: 'villager' } },
    attributes: {
      letters_sent: {
        subject: 'agent',
        value: { kind: 'number', min: 0, max: 999, integer: true },
        default: 0,
      },
      letters_delivered: {
        subject: 'agent',
        value: { kind: 'number', min: 0, max: 999, integer: true },
        default: 0,
      },
      last_status: {
        subject: 'agent',
        value: { kind: 'number', min: 0, max: 599, integer: true },
        default: 0,
      },
    },
  });

  const catalog = defineCatalog(vocabulary, [
    defineInteraction({
      id: 'send_letter',
      description: 'Send a letter to someone.',
      target: {},
      params: { kind: { kind: 'enum', values: ['invite', 'warning'] } },
      // Pure, as always: the effect counts the letter. It does not send it.
      effects: (ctx) => [{ op: 'add', attr: 'letters_sent', subject: ctx.actor, delta: 1 }],
    }),
    defineInteraction({
      id: 'wave',
      description: 'Wave at someone.',
      target: {},
      effects: () => [],
    }),
    // How a call went comes back through this interaction and no other way.
    defineMcpResultInteraction({
      intents: ['send_letter'],
      numbers: { status: { min: 0, max: 599 } },
      effects: (ctx) => [
        ...(ctx.id('outcome') === 'ok'
          ? [{ op: 'add', attr: 'letters_delivered', subject: ctx.actor, delta: 1 } as const]
          : []),
        ...(ctx.id('outcome') === 'started'
          ? []
          : [
              {
                op: 'set',
                attr: 'last_status',
                subject: ctx.actor,
                value: ctx.number('status'),
              } as const,
            ]),
      ],
    }),
  ]);

  // What follows a committed `send_letter`, as data.
  const intents: { intents: Record<string, McpIntentSpec> } = {
    intents: {
      send_letter: {
        tool: 'deliver',
        arguments: {
          to: { param: 'target' },
          kind: { param: 'kind', map: { invite: 'Invitation', warning: 'Warning' } },
          priority: { const: 2 },
          key: { event: 'id' },
        },
      },
    },
  };

  return { vocabulary, catalog, world: createWorld(vocabulary), intents };
}
