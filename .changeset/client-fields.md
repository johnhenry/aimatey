---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-middleware": patch
"@johnhenry/aimatey-utils": minor
---

Fields of OpenAI and Anthropic clients that aimatey has no place for are no longer dropped in silence (#532).

- Each such field that does not reach the provider has a warning in `metadata.warnings` of the answer, for example for `n` and `logprobs`.
- From an OpenAI client to the OpenAI backend: `metadata`, `parallel_tool_calls`, `prompt_cache_key`, `prompt_cache_retention`, `reasoning_effort`, `safety_identifier`, `service_tier`, `store`, `verbosity`, `strict` of a tool, and `detail` of an image.
- From an Anthropic client to the Anthropic backend: `disable_parallel_tool_use`, `inference_geo`, `output_config`, `service_tier`, `metadata.user_id`, and `strict` of a tool. The schema in `output_config.format` goes to every provider.
- Both backends send them only to the provider's own address. With another `baseURL`, set the new option `clientFields: true` for a proxy to that provider.
- Each backend has a warning for `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `user` and `custom.thinking` when it does not send them. There is none for a lost `cache_control`, which has no effect on the answer.
- Tools that Anthropic defines, such as web search, are left out with a warning. Before, they were sent without their type, which is an error.
- The caching middleware tells requests apart by those of these fields that change the answer, and by the schema for the answer.
