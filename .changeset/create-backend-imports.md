---
'@johnhenry/aimatey-cli': patch
---

`ai-matey create-backend` writes modules that load. Before, every module imported from `@johnhenry/aimatey/adapters/backend`, which does not exist; now it imports the adapter from its own package (`@johnhenry/aimatey-backend/groq`, `@johnhenry/aimatey-native-apple`, ...), and the command prints which package to install.

Also fixed in the generated modules:

- Anthropic: the base URL had no `/v1`, so every request failed.
- OpenAI: the organization is sent as the `OpenAI-Organization` header, and `OPENAI_ORG` is read even without an answer in the wizard. It had no effect before.
- node-llamacpp: the wizard always asks for the model path, and a module without one reads `LLAMACPP_MODEL_PATH`.
- Apple: the sampling mode `default` does not exist and is no longer written.
- Quotes and backslashes in an answer no longer break the module.

The wizard accepts decimal numbers and 0, `--base-url` works for Hugging Face and is refused for providers without a base URL, and options that no adapter reads (`maxRetries`, and `timeout` for Hugging Face) are gone. `timeout` is now described as what it is: the timeout for listing models.
