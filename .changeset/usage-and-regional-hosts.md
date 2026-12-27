---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": patch
---

- OpenAI's regional hosts, such as `eu.api.openai.com`, count as OpenAI: with them as `baseURL`, `clientFields` and `decisions` of the OpenAI backend are on by default, and audio is checked for the formats that OpenAI takes.
- A plain answer without `usage` no longer fails with the Mistral, Fireworks, AWS Bedrock and Anthropic backends, nor a stream of the Anthropic one. Its `usage` is `undefined`, so it is now optional in the types of these answers.
- The Mistral backend sends `stopSequences`, as `stop`. Replicate cannot, and has a warning.
- The Mistral frontend passes `stop` on, and refuses a `content` that is neither text nor a list.
