---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-wrapper": patch
---

Tools that Anthropic runs work for an Anthropic client with the Anthropic backend (#554): web search, web fetch, code execution and tool search, in any dated version and with all their settings.

- The client gets the calls and results as the API sends them, in streams too, and they go back unchanged with the next request. The same goes for `container`, `stop_reason: "pause_turn"`, `usage.server_tool_use` and the `caller` of a call.
- `defer_loading` and `allowed_callers` of a tool are sent. With other backends there is a warning for them.
- Clients of other formats get only the text of the answer.
- As with other fields of Anthropic, all this is sent only to Anthropic's own address, or with `clientFields: true`. Other backends leave the tools out with a warning, and get earlier calls and results as text, now without what only Anthropic can read.

In a stream of the Anthropic backend, the input tokens are now those at the end of the answer. Anthropic counts the results of its tools only there, so the usage was too low.

**Types:** `AnthropicContentBlock` has the blocks of these tools too, and `stop_reason` can be `pause_turn`. Code that lists all cases may have to add them.
