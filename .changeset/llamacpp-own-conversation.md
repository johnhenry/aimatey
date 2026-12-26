---
'@johnhenry/aimatey-native-node-llamacpp': patch
---

Security fix: each request is a conversation of its own. One chat session served all requests of a backend, so the model saw what earlier requests had said, and could repeat it in answers to other users.

What changes for you:

- **Send the whole conversation with each request**, as with every other backend. The backend remembers nothing between requests. Before, the model got only the system messages and the last message of a request, and the rest from its memory.
- **Answers differ from before.** The messages now use the chat template of the model. Before, they were one text with `System:`, `User:` and `Assistant:` in it.
- **The oldest exchanges are left out** when a conversation is longer than the context, with a warning in `metadata.warnings`. The system message and the last question always stay; if they alone leave no room for an answer, the request fails with `CONTEXT_LENGTH_EXCEEDED`.
- **`maxTokens` has to be a positive integer.** The backend refuses 0, a negative number and `NaN` with `INVALID_PARAMETERS`, as a `Bridge` does. Before, they meant "no limit" when you called the backend directly.
- An answer ends with the context at the latest, and one that is cut off has the finish reason `length` instead of `stop`.

Also fixed: streams work with the frontends that need the metadata of the `start` chunk, such as OpenAI. The abort signal stops the generation or the wait for earlier requests, streams arrive while the model writes, and errors and `dispose()` free the model. Requests on one backend take turns, in the order in which they came.
