/** Wires a backend and a sandbox into `bridge.runTools` for the runner. */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { codeProtocol, textProtocol, buildLegacyCodePrompt, type CodeExecutor } from '@johnhenry/aimatey-tool-protocols';
import { instrumentBackend, instrumentExecutor, type RunnerDeps } from './runner.js';
import { guardBackend, type SpendGuard } from './spend.js';

export function makeDeps(base: BackendAdapter, makeExecutor: () => CodeExecutor, guard?: SpendGuard): RunnerDeps {
  return {
    runTools(protocol, options, probe, arm) {
      const paid = guard ? guardBackend(base, guard, (usd) => (probe.costUsd += usd)) : base;
      const bridge = new Bridge(new OpenAIFrontendAdapter(), instrumentBackend(paid, probe));
      const withProtocol =
        protocol === 'native'
          ? options
          : {
              ...options,
              protocol:
                protocol === 'text'
                  ? textProtocol()
                  : codeProtocol({
                      executor: instrumentExecutor(makeExecutor(), probe),
                      ...(arm?.prompt === 'legacy' && { systemPrompt: buildLegacyCodePrompt }),
                      ...(arm?.retryHint && { retryHint: true }),
                      ...(arm?.silentHint && { silentHint: true }),
                      ...(arm?.onDemand && { onDemandThreshold: 0 }),
                    }),
            };
      return bridge.runTools(withProtocol);
    },
  };
}
