import { AnthropicBackendAdapter } from './providers/anthropic.js';

/** An adapter that only converts, for another backend with models of Anthropic. */
export const createAnthropicConverter = (): Pick<AnthropicBackendAdapter, 'fromIR'> =>
  new AnthropicBackendAdapter({ apiKey: '' });
