---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": patch
---

Tools work with `AzureOpenAIBackendAdapter` and `CloudflareBackendAdapter` (#490). `tools` and `toolChoice` are sent, the calls of the model come back as `tool_use`, streamed too, and `capabilities.tools` is `true`. Before, the tools were dropped with a warning, and the calls and results of a conversation went out as the JSON of our own format in a text, with the role `tool` and no `tool_call_id`.

The backends whose provider has no tools (Perplexity, Replicate, and the retired Anyscale and GitHub Models) write the calls and results as text that a model can read, for example `[Called time: {"zone":"UTC"}]` and `[Result of time: noon]`. They have a warning of the category `tool-unsupported` for that and for dropped `tools`, also at the start of a stream.

The catalog no longer has `unsupportedTools` for `azure-openai` and `cloudflare`.
