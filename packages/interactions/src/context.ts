/**
 * The read-only view of the world handed to predicates, narrowing functions
 * and effect functions.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import type { Id, InteractionContext, Params, Vocabulary, World } from './types.js';
import { assessClaim, getFact } from './world.js';

export function createContext(
  vocabulary: Vocabulary,
  world: World,
  actor: Id,
  params: Params
): InteractionContext {
  const role = vocabulary.agents[actor]?.role;
  if (role === undefined) {
    throw new InteractionError('context_misuse', 'actor is not a declared agent');
  }
  const frozen = Object.freeze({ ...params });
  const fact = (attr: Id, subject: Id, object?: Id) =>
    getFact(vocabulary, world, attr, subject, object);
  const param = (name: Id) => {
    if (!Object.hasOwn(frozen, name)) {
      throw new InteractionError('context_misuse', `parameter ${name} is not set`);
    }
    return frozen[name];
  };
  return Object.freeze({
    world,
    vocabulary,
    actor,
    role,
    params: frozen,
    fact,
    num(attr: Id, subject: Id, object?: Id): number {
      const value = fact(attr, subject, object);
      if (typeof value !== 'number') {
        throw new InteractionError('context_misuse', `fact ${attr} is not numeric`);
      }
      return value;
    },
    flag(attr: Id, subject: Id, object?: Id): boolean {
      const value = fact(attr, subject, object);
      if (typeof value !== 'boolean') {
        throw new InteractionError('context_misuse', `fact ${attr} is not boolean`);
      }
      return value;
    },
    belief: (claim: Id, subject: Id) => assessClaim(world, actor, claim, subject),
    id(name: Id): Id {
      const value = param(name);
      if (typeof value !== 'string') {
        throw new InteractionError('context_misuse', `parameter ${name} is not an id`);
      }
      return value;
    },
    number(name: Id): number {
      const value = param(name);
      if (typeof value !== 'number') {
        throw new InteractionError('context_misuse', `parameter ${name} is not a number`);
      }
      return value;
    },
  });
}
