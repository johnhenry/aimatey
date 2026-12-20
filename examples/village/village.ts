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
  defineCatalog,
  defineHearInteraction,
  takeTurn,
  type Catalog,
  type ClaimCandidate,
  type Engine,
  type Id,
  type InteractionSpec,
  type TurnDecider,
  type TurnOptions,
  type TurnResult,
  type TurnVoice,
  type World,
} from '@johnhenry/aimatey-interactions';
import {
  VILLAGE_CLAIMS,
  createVillageWorld,
  villageHearFrom,
  villageInteractions,
  villageVocabulary,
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
 * The most a typed statement can be worth as a belief. The guard opens the
 * granary at a net belief of 0.5, so this has to stay below that.
 */
export const PLAYER_STATEMENT_MAX_CONFIDENCE = 0.45;

/**
 * How a villager comes to believe something a player typed. Same id and
 * shape as the fixture's `hear_statement`, with a ceiling on the confidence.
 *
 * The fixture's own has none, and `takeTurn` records a heard claim at
 * `weight * probability` with a default weight of 0.5. A model that is sure
 * the words were said (probability 1) therefore writes a belief at exactly
 * 0.5, which is the guard's threshold: one typed sentence would be enough to
 * make `grant_access` legal. With the ceiling in the catalog, the validator
 * rejects such a belief from anyone, whatever weight a host passes.
 */
export const hearStatement: InteractionSpec = defineHearInteraction(villageVocabulary, {
  id: 'hear_statement',
  claims: VILLAGE_CLAIMS,
  maxConfidence: PLAYER_STATEMENT_MAX_CONFIDENCE,
});

/**
 * The fixture's seventeen interactions, the capped `hear_statement` above
 * and the fixture's `hear_from` (what another villager said, source
 * `told_by:<speaker>`).
 */
export const villageExampleCatalog: Catalog = defineCatalog(villageVocabulary, [
  ...villageInteractions,
  hearStatement,
  villageHearFrom,
]);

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
  /** The declared agent who said it, when the host knows. */
  readonly speaker?: Id;
  /**
   * `player` (default): typed by a person. Claims in it are recorded with
   * source `player_statement`, capped at
   * {@link PLAYER_STATEMENT_MAX_CONFIDENCE}. `villager`: said in the world
   * by `speaker`; claims are recorded with source `told_by:<speaker>`.
   */
  readonly via?: 'player' | 'villager';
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
}

/** The `takeTurn` options for one villager hearing (or not hearing) something. */
export function villageTurnOptions(
  actorId: Id,
  stimulus: VillageStimulus | undefined,
  config: VillageTurnConfig
): TurnOptions {
  const persona = (config.personas ?? VILLAGE_PERSONAS)[actorId];
  const byVillager = stimulus?.via === 'villager' && stimulus.speaker !== undefined;
  return {
    decider: config.decider,
    fallback: 'wait',
    ...(persona === undefined ? {} : { persona }),
    ...(config.voice ? { voice: config.voice } : {}),
    ...(config.model === undefined ? {} : { model: config.model }),
    ...(config.onDeciderError ? { onDeciderError: config.onDeciderError } : {}),
    ...(stimulus
      ? {
          perception: {
            text: stimulus.text,
            ...(stimulus.speaker === undefined ? {} : { speaker: stimulus.speaker }),
          },
        }
      : {}),
    ...(stimulus?.claims?.length
      ? {
          claims: {
            interactionId: byVillager ? 'hear_from' : 'hear_statement',
            candidates: stimulus.claims,
          },
        }
      : {}),
  };
}

/** What the simulation's turn callback resolves to here. */
export interface VillageTurnResult extends SimulationTurnResult {
  /** Everything `takeTurn` reported. */
  readonly turn: TurnResult;
  /** Stimuli put back for a later tick (a turn hears one thing at a time). */
  readonly deferred: number;
}

/**
 * `takeTurn` as a simulation turn callback.
 *
 * - `usedModel` is `TurnResult.modelUsed`, so only turns that reached the
 *   decider count against the budgets.
 * - The first waiting stimulus becomes the turn's `perception`. A turn has
 *   one perception and one speaker, so any others are queued again and are
 *   heard on later ticks, each as a turn of its own.
 * - `ctx.signal` is passed on, so aborting the run aborts the decision.
 */
export function createVillageTurn(
  config: VillageTurnConfig
): Turn<VillageStimulus, VillageTurnResult> {
  return async (engine, actorId, ctx) => {
    const [first, ...later] = ctx.stimuli;
    const turn = await takeTurn(engine, actorId, {
      ...villageTurnOptions(actorId, first, config),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    // Only after the turn resolved: if it throws, the scheduler puts every
    // stimulus back itself.
    for (const stimulus of later) {
      ctx.enqueue(actorId, stimulus);
    }
    return { usedModel: turn.modelUsed, turn, deferred: later.length };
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
