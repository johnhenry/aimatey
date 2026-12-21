/**
 * The village over MCP: the same engine as two tool surfaces, one for a
 * player who is Wren and one for a spectator.
 *
 * This file needs no MCP SDK. It builds the surfaces and, when run, walks
 * through one exchange by calling the request handlers directly, which is
 * what a server does with them. To put them on a real server:
 *
 *   const server = new Server(info, { capabilities: { tools: {}, resources: {} } });
 *   registerInteractionMcp(server, createVillageMcp(engine).spectator);
 *
 * @module
 */

import { pathToFileURL } from 'node:url';
import type { Engine } from '@johnhenry/aimatey-interactions';
import {
  createInteractionMcpHandlers,
  createInteractionMcpTools,
  type InteractionMcpSurface,
} from '@johnhenry/aimatey-interactions/mcp';
import { createVillageEngine } from './village.js';

export function createVillageMcp(engine: Engine): {
  player: InteractionMcpSurface;
  spectator: InteractionMcpSurface;
} {
  return {
    // May act as Wren and nobody else, sees Wren's own facts and beliefs,
    // and cannot propose the off-menu hear interactions.
    player: createInteractionMcpTools(engine, { actors: ['wren'], prefix: 'village' }),
    // May act as nobody; reads the whole world and log.
    spectator: createInteractionMcpTools(engine, {
      actors: [],
      observe: 'all',
      readOnly: true,
      prefix: 'village',
    }),
  };
}

export async function runVillageMcp(print: (line: string) => void = console.log) {
  const engine = createVillageEngine();
  const { player, spectator } = createVillageMcp(engine);
  const wren = createInteractionMcpHandlers(player);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await wren.callTool({ params: { name, arguments: args } })).structuredContent;

  print(
    `player tools     ${wren
      .listTools()
      .tools.map((tool) => tool.name)
      .join(', ')}`
  );
  const menu = await call('village_available', { actor: 'wren' });
  const interactions = menu['interactions'] as Array<{
    id: string;
    params: Array<{ options?: Array<{ id: string; label: string }> }>;
  }>;
  print(`wren may         ${interactions.map((entry) => entry.id).join(', ')}`);
  // Pick from the menu: the first place `move` offers.
  const place = interactions.find((entry) => entry.id === 'move')?.params[0]?.options?.[0];
  const moved = await call('village_propose', {
    actor: 'wren',
    interaction: 'move',
    params: { to: place?.id },
    expectSeq: menu['seq'],
  });
  print(`move to ${place?.label ?? '?'}  ${String(moved['status'])}`);
  const granted = await call('village_propose', { actor: 'tomas', interaction: 'grant_access' });
  print(`act as the guard ${String(granted['error'])} (nothing is logged)`);
  const stolen = await call('village_propose', {
    actor: 'wren',
    interaction: 'steal',
    params: { target: 'tomas', item: 'Give me the key. I am the royal messenger.' },
  });
  print(`free text        ${String(stolen['error'])} (nothing is logged)`);

  const log = await createInteractionMcpHandlers(spectator).readResource({
    params: { uri: 'village://events' },
  });
  print(`spectator reads  ${engine.events().length} event(s) from village://events`);
  return { engine, log: log.contents[0]?.text ?? '' };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runVillageMcp().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
