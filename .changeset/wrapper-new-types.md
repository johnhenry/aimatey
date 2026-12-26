---
"@johnhenry/aimatey-wrapper": patch
---

`new OpenAI({ backend })` and `new Anthropic({ backend })`, the style of the readme, now type check. They worked at run time, but both were declared as plain functions, so strict TypeScript reported TS7009 and without `strict` the client was `any`. `OpenAI(backend)` stays as it is. The types are exported as `OpenAIConstructor` and `AnthropicConstructor`.
