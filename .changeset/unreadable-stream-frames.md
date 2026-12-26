---
'@johnhenry/aimatey-backend': patch
---

A stream of the Anthropic, Gemini, Ollama and Bedrock backends that has a frame which is not JSON now ends with a `STREAM_PARSE_ERROR`, as with the OpenAI-style backends. Before, the frame was logged and left out, so an answer with a part missing looked complete. Empty lines, comments that keep the connection open and `[DONE]` are skipped as before, now without a warning. A body that ends in the middle of a frame stays a `STREAM_INTERRUPTED`, which can be retried.
