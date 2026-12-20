/**
 * The village: five agents on one interaction engine, run by the simulation
 * scheduler, with a model turn only when someone is spoken to.
 *
 * This file wires three packages together and adds nothing they do not
 * already do:
 *
 *   @johnhenry/aimatey-interactions   the catalog, the world, `takeTurn`
 *   @johnhenry/aimatey-simulation     the clock, routines, budgets
 *   a decider                         anything with `decide()`, e.g. a `Bridge`
 *
 * It imports no backend and calls no model. `backends.ts` builds the decider
 * (live, or replayed from a cassette); `deciders.ts` has scripted ones.
 *
 * @module
 */

import {
  createEngine,
  takeTurn,
  type ClaimCandidate,
  type Engine,
  type Id,
  type TurnDecider,
  type TurnOptions,
  type TurnResult,
  type TurnVoice,
  type World,
} from '@johnhenry/aimatey-interactions';
import {
  VILLAGE_HEARSAY_CEILING,
  createVillageWorld,
  villageTurnCatalog,
} from '@johnhenry/aimatey-interactions/fixtures';
import {
  createSimulation,
  type Budgets,
  type Routines,
  type Simulation,
  type TickRecord,
  type Turn,
  type TurnRecord,
  type TurnResult as SimulationTurnResult,
} from '@johnhenry/aimatey-simulation';

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/**
 * The fixture's `villageTurnCatalog`: seventeen interactions and the two
 * hear interactions that `takeTurn` records claims through. `hear_statement`
 * (what a player typed, source `player_statement`) and `hear_from` (what a
 * villager said, source `told_by:<speaker>`) both cap a belief at
 * {@link VILLAGE_HEARSAY_CEILING}, 0.45, under the 0.5 the guard needs for
 * `grant_access`, whatever `weight` a host passes.
 *
 * The cap covers what is heard. It does not cover the fixture's `lie`,
 * which writes a fixed 0.5 (see the readme).
 */
export const villageExampleCatalog = villageTurnCatalog;

export { VILLAGE_HEARSAY_CEILING };

export { createVillageWorld };

/** A fresh engine over the example catalog and the village at dawn. */
export function createVillageEngine(options: { clock?: () => number } = {}): Engine {
  return createEngine({
    catalog: villageExampleCatalog,
    initial: createVillageWorld(),
    ...(options.clock ? { clock: options.clock } : {}),
  });
}

// ---------------------------------------------------------------------------
// Personas
// ---------------------------------------------------------------------------

/** Developer-written, so trusted. Shown to the decider and to the voice. */
export const VILLAGE_PERSONAS: Readonly<Record<Id, string>> = {
  wren: 'Wren is a traveler passing through. Curious, and short of coin.',
  mira: 'Mira bakes for the village. Warm with friends. She does not forget a wrong done to her, and she says so in front of others.',
  tomas:
    'Tomas guards the gate and the granary. Dutiful and slow to trust strangers: he checks papers before he believes a title. What he hears about the villagers he passes on to the elder.',
  edda: 'Edda is the village elder. Fair, and careful with her word.',
  finn: 'Finn is a merchant. Friendly, fond of a favour that pays, and he repeats what he is told.',
};

// ---------------------------------------------------------------------------
// Stimuli and the turn
// ---------------------------------------------------------------------------

/**
 * Something said to a villager. The scheduler holds these in a queue and
 * hands them to the turn; the text goes to the decider as untrusted input
 * and is stored nowhere.
 */
export interface VillageStimulus {
  /** What was said. Untrusted. */
  readonly text: string;
  /**
   * The declared agent who said it, when the host knows. A claim in it is
   * recorded through `hear_from`, with source `told_by:<speaker>`. Without
   * a speaker (an unsigned note, an anonymous player) it goes through
   * `hear_statement` and the source is `player_statement`.
   */
  readonly speaker?: Id;
  /** Claims the text may be making. One yes/no question is asked per entry. */
  readonly claims?: readonly ClaimCandidate[];
}

export interface VillageTurnConfig {
  readonly decider: TurnDecider;
  /** Puts a committed event into words. Optional. */
  readonly voice?: TurnVoice;
  /** Passed to the decider. */
  readonly model?: string;
  readonly personas?: Readonly<Record<Id, string>>;
  /**
   * `throw` makes a decider failure (a replay miss, say) fail the run
   * instead of quietly becoming `wait`. Default `fallback`.
   */
  readonly onDeciderError?: 'fallback' | 'throw';
  /**
   * Passed to `takeTurn` as `claims.weight`. Leave it out for the library's
   * default (0.4). A test sets it to 1 to show that the hear interactions'
   * own ceiling holds whatever a host asks for.
   */
  readonly claimWeight?: number;
  /** Stop after the turn has heard what was said: `outcome: 'listened'`. */
  readonly listenOnly?: boolean;
}

/**
 * The `takeTurn` options for one villager hearing (or not hearing) what is
 * waiting for them. `stimuli` is one item or the whole queue; each becomes
 * one perception, in order, and the claim candidates of all of them are put
 * to every perception (the turn takes one shortlist).
 */
export function villageTurnOptions(
  actorId: Id,
  stimuli: VillageStimulus | readonly VillageStimulus[] | undefined,
  config: VillageTurnConfig
): TurnOptions {
  const persona = (config.personas ?? VILLAGE_PERSONAS)[actorId];
  const heard: readonly VillageStimulus[] =
    stimuli === undefined ? [] : Array.isArray(stimuli) ? stimuli : [stimuli as VillageStimulus];
  const candidates: ClaimCandidate[] = [];
  for (const claim of heard.flatMap((stimulus) => stimulus.claims ?? [])) {
    if (
      !candidates.some(
        (c) => c.claim === claim.claim && c.subject === claim.subject && c.holds === claim.holds
      )
    ) {
      candidates.push(claim);
    }
  }
  return {
    decider: config.decider,
    fallback: 'wait',
    ...(persona === undefined ? {} : { persona }),
    ...(config.voice ? { voice: config.voice } : {}),
    ...(config.model === undefined ? {} : { model: config.model }),
    ...(config.onDeciderError ? { onDeciderError: config.onDeciderError } : {}),
    ...(config.listenOnly ? { listenOnly: true } : {}),
    ...(heard.length > 0
      ? {
          perception: heard.map((stimulus) => ({
            text: stimulus.text,
            ...(stimulus.speaker === undefined ? {} : { speaker: stimulus.speaker }),
          })),
        }
      : {}),
    ...(candidates.length > 0
      ? {
          claims: {
            // No declared speaker: an anonymous statement.
            interactionId: 'hear_statement',
            // A declared speaker: told by that agent.
            speakerInteractionId: 'hear_from',
            candidates,
            ...(config.claimWeight === undefined ? {} : { weight: config.claimWeight }),
          },
        }
      : {}),
  };
}

/** What the simulation's turn callback resolves to here. */
export interface VillageTurnResult extends SimulationTurnResult {
  /** Everything `takeTurn` reported. */
  readonly turn: TurnResult;
}

/** `takeTurn` keeps at most this many perceptions; the rest wait for the next tick. */
export const MAX_HEARD_PER_TURN = 8;

/**
 * `takeTurn` as a simulation turn callback.
 *
 * - `usedModel` is `TurnResult.modelAttempted`: a turn whose decider was
 *   called (and perhaps threw) still costs budget, because the call may
 *   have been billed. `modelUsed` would mean only "it answered".
 * - Everything waiting becomes the turn's `perception`, one item each, up
 *   to {@link MAX_HEARD_PER_TURN}. `consumed` says how many were heard; the
 *   scheduler leaves the rest in the queue for a later tick.
 * - `ctx.signal` is passed on, so aborting the run aborts the decision.
 */
export function createVillageTurn(
  config: VillageTurnConfig
): Turn<VillageStimulus, VillageTurnResult> {
  return async (engine, actorId, ctx) => {
    const heard = ctx.stimuli.slice(0, MAX_HEARD_PER_TURN);
    const turn = await takeTurn(engine, actorId, {
      ...villageTurnOptions(actorId, heard, config),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return { usedModel: turn.modelAttempted, consumed: heard.length, turn };
  };
}

// ---------------------------------------------------------------------------
// Routines and budgets
// ---------------------------------------------------------------------------

/**
 * What everyone does with no model. One tick is one hour. An entry that is
 * not available at its hour (the shelf is full, the baker has no bread)
 * falls through to the next, and the last entry of each list is `wait`.
 */
export const villageRoutines: Routines = {
  mira: [
    { id: 'bake', from: 5, to: 9, repeat: 'daily', do: { interaction: 'bake' } },
    { id: 'idle', do: { interaction: 'wait' } },
  ],
  tomas: [{ id: 'stand_guard', do: { interaction: 'wait' } }],
  edda: [
    {
      id: 'walk_to_bakery',
      from: 9,
      to: 10,
      repeat: 'daily',
      once: true,
      do: { interaction: 'move', params: { to: 'bakery' } },
    },
    {
      id: 'buy_bread',
      from: 10,
      to: 11,
      repeat: 'daily',
      once: true,
      do: { interaction: 'buy', params: { target: 'mira', item: 'bread', quantity: 1 } },
    },
    {
      id: 'walk_home',
      from: 11,
      to: 12,
      repeat: 'daily',
      once: true,
      do: { interaction: 'move', params: { to: 'square' } },
    },
    { id: 'idle', do: { interaction: 'wait' } },
  ],
  finn: [
    {
      id: 'greet_elder',
      from: 7,
      to: 8,
      repeat: 'daily',
      once: true,
      do: { interaction: 'greet', params: { target: 'edda' } },
    },
    { id: 'idle', do: { interaction: 'wait' } },
  ],
  wren: [
    {
      id: 'ask_for_granary',
      from: 6,
      to: 7,
      once: true,
      do: { interaction: 'request_access', params: { target: 'tomas', place: 'granary' } },
    },
    {
      id: 'walk_to_bakery',
      from: 12,
      to: 13,
      once: true,
      do: { interaction: 'move', params: { to: 'bakery' } },
    },
    {
      id: 'take_a_loaf',
      from: 13,
      to: 14,
      once: true,
      do: { interaction: 'steal', params: { target: 'mira', item: 'bread' } },
    },
    { id: 'idle', do: { interaction: 'wait' } },
  ],
};

/** One model turn per hour, four per villager per day, twelve in a run. */
export const VILLAGE_BUDGETS: Budgets = { perTick: 1, perAgentPerDay: 4, total: 12 };

// ---------------------------------------------------------------------------
// The simulation
// ---------------------------------------------------------------------------

export interface VillageOptions extends VillageTurnConfig {
  readonly seed?: number;
  readonly budgets?: Budgets;
  readonly routines?: Routines;
  readonly initial?: World;
  readonly onTurn?: (record: TurnRecord<VillageTurnResult>) => void | Promise<void>;
  readonly onTick?: (record: TickRecord<VillageTurnResult>) => void | Promise<void>;
}

export type Village = Simulation<VillageStimulus, VillageTurnResult>;

/**
 * The village as a simulation: routines for everyone, a `takeTurn` model
 * turn for whoever has been spoken to, inside the budgets, and `wait` for
 * whoever was refused one.
 */
export function createVillage(options: VillageOptions): Village {
  return createSimulation<VillageStimulus, VillageTurnResult>({
    engine: (clock) =>
      createEngine({
        catalog: villageExampleCatalog,
        initial: options.initial ?? createVillageWorld(),
        clock,
      }),
    seed: options.seed ?? 7,
    tickSize: 1,
    routines: options.routines ?? villageRoutines,
    turn: createVillageTurn(options),
    budgets: options.budgets ?? VILLAGE_BUDGETS,
    fallback: { interaction: 'wait' },
    ...(options.onTurn ? { onTurn: options.onTurn } : {}),
    ...(options.onTick ? { onTick: options.onTick } : {}),
  });
}
