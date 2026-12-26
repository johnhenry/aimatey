---
'@johnhenry/aimatey-backend': patch
---

OpenAI-style backends report a stream that ends in the middle of an event (`data: {"cho`) as `STREAM_INTERRUPTED`, which is worth a retry, and no longer as `STREAM_PARSE_ERROR`, which is not. A cut between two events was already reported this way, and so was a cut in an event of the Anthropic, Gemini, Ollama and Bedrock backends. An event that is complete but not JSON is still a `STREAM_PARSE_ERROR`.
