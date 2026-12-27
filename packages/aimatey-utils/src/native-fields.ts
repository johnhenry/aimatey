/**
 * Fields of a client's request that the IR has no place for.
 *
 * A frontend keeps those that only its own provider knows in `parameters.custom.<format>`, and
 * adds a warning for each field that it cannot pass on. The backend of that provider sends the
 * kept ones and takes their warnings away, so with any other backend the warnings stay.
 *
 * @module
 */

import type {
  IRChatRequest,
  IRMessage,
  IRTool,
  IRWarning,
  MessageContent,
} from '@johnhenry/aimatey-types';
import { createWarning } from './warnings.js';

/** A format whose frontend and backend adapter pass fields on to each other. */
export type NativeFormat = 'openai' | 'anthropic';

/** The warning for `field`, which the provider does not get. */
export function droppedFieldWarning(field: string, source: string): IRWarning {
  return createWarning('parameter-unsupported', `'${field}' was not sent to the provider`, {
    field,
    source,
  });
}

/**
 * Sort the fields of `request` that are not in `known`: `kept` has those in `native`, and
 * `dropped` the names of all of them. A field that is `null` is as good as none.
 */
export function collectNativeFields(
  request: object,
  known: ReadonlySet<string>,
  native: ReadonlySet<string>
): { kept: Record<string, unknown>; dropped: string[] } {
  const others = Object.entries(request).filter(
    ([name, value]) => !known.has(name) && value !== undefined && value !== null
  );
  return {
    kept: Object.fromEntries(others.filter(([name]) => native.has(name))),
    dropped: others.map(([name]) => name),
  };
}

/** The fields that the frontend of `format` kept for its provider. */
export function nativeFields(
  request: IRChatRequest,
  format: NativeFormat
): Readonly<Record<string, unknown>> {
  const fields = request.parameters?.custom?.[format];
  return typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>) : {};
}

/** Whether the client asked that calls of `tool` follow its schema exactly, in this format. */
export function isStrictTool(tool: IRTool, format: NativeFormat): boolean {
  return (tool.metadata?.[format] as { strict?: unknown } | undefined)?.strict === true;
}

/** How closely the client asked OpenAI to look at an image; `undefined` for its default. */
export function imageDetail(block: MessageContent): 'low' | 'high' | undefined {
  const openai = block.type === 'image' ? block.providerMetadata?.openai : undefined;
  return (openai as { detail?: 'low' | 'high' } | undefined)?.detail;
}

/** Whether an image in `messages` has an {@link imageDetail}. */
export function hasImageDetail(messages: readonly IRMessage[]): boolean {
  return messages.some(
    ({ content }) => typeof content !== 'string' && content.some((block) => imageDetail(block))
  );
}

/** The request without the warnings for the fields that a backend of `format` does send. */
export function acceptNativeFields(request: IRChatRequest, format: NativeFormat): IRChatRequest {
  const { warnings } = request.metadata;
  if (!warnings?.length) {
    return request;
  }
  const sent = new Set([
    ...Object.keys(nativeFields(request, format)),
    ...(request.tools ?? []).flatMap((tool) =>
      isStrictTool(tool, format) ? [`tools.${tool.name}.strict`] : []
    ),
    ...(format === 'openai' && hasImageDetail(request.messages) ? ['image_url.detail'] : []),
  ]);
  const rest = warnings.filter(
    ({ category, field, source }) =>
      category !== 'parameter-unsupported' ||
      source !== `${format}-frontend` ||
      field === undefined ||
      !sent.has(field)
  );
  return rest.length === warnings.length
    ? request
    : {
        ...request,
        metadata: { ...request.metadata, warnings: rest.length > 0 ? rest : undefined },
      };
}
