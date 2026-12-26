---
'@johnhenry/aimatey-backend': minor
---

`AWSBedrockBackendAdapter` reads the binary event stream that Bedrock sends (#387). Before, a stream from AWS had only the `start` chunk: no text, no `done` and no `error`.

- `done` has the token usage. It comes after the `metadata` event, or at the end of the body.
- An error that Bedrock sends inside the stream is an `error` chunk with `statusCode` and `retryable`. `throttlingException`, `internalServerException`, `serviceUnavailableException` and `modelStreamErrorException` can be retried.
- A stream that ends before `messageStop`, or that has a wrong checksum, ends in an `error` chunk with the code `STREAM_INTERRUPTED`.
- Lines of JSON, which some proxies send, are still read. A body that is not declared as an event stream is recognized by its first byte.
- The request asks for `application/vnd.amazon.eventstream` in its `Accept` header, instead of `application/json`.

Gemini: a stream error that is printed over several lines keeps its message and its code.
