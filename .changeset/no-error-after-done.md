---
'@johnhenry/aimatey-backend': patch
---

The Anthropic, AWS Bedrock, Gemini, GitHub Models and Ollama adapters no longer yield `error` after `done` when the connection is lost, or for Anthropic an error event arrives, once the answer is complete.
