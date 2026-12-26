---
'@johnhenry/aimatey-frontend': patch
---

`MistralFrontendAdapter`: a stream that fails now ends with an error object in Mistral's format, `data: {"object":"error","message":...,"type":...,"param":null,"code":...}`. Before, it ended without a sign of the failure, and a stream that threw passed the exception on. The OpenAI, Anthropic, Gemini and Ollama frontends already did this in their formats.
