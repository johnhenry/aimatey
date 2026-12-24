/**
 * `CodeRunResult.fuelUsed` from `andboxExecutor` (#253), with a scripted
 * andbox: when there is a figure to report, and when there is not.
 */

import { describe, it, expect } from 'vitest';
import { andboxExecutor } from '@johnhenry/aimatey-tool-protocols';

type Stats = { fuelUsed?: number; peakMemoryBytes?: number };

const run = (stats: (() => Stats) | undefined, evaluate: () => Promise<unknown>) =>
  andboxExecutor({
    andbox: {
      createSandbox: () =>
        Promise.resolve({ evaluate, dispose: () => undefined, ...(stats && { stats }) }),
    },
  }).run('code', { callTool: () => Promise.resolve(null), toolNames: [] });

const ok = (): Promise<unknown> => Promise.resolve(1);
const fail = (): Promise<unknown> => Promise.reject(new Error('stopped'));

describe('andboxExecutor fuelUsed', () => {
  it('passes the figure through, 0 included', async () => {
    expect(await run(() => ({ fuelUsed: 12, peakMemoryBytes: 900 }), ok)).toEqual({
      logs: [],
      result: 1,
      fuelUsed: 12,
    });
    expect((await run(() => ({ fuelUsed: 0, peakMemoryBytes: 900 }), ok)).fuelUsed).toBe(0);
  });

  it('is set on a failed snippet', async () => {
    const out = await run(() => ({ fuelUsed: 7, peakMemoryBytes: 900 }), fail);
    expect(out.error?.message).toBe('stopped');
    expect(out.fuelUsed).toBe(7);
  });

  it('is absent, not 0, when the engine never reported', async () => {
    expect(await run(() => ({ fuelUsed: 0, peakMemoryBytes: 0 }), fail)).not.toHaveProperty(
      'fuelUsed'
    );
  });

  it('is absent for an andbox without stats', async () => {
    expect(await run(undefined, ok)).toEqual({ logs: [], result: 1 });
  });
});
