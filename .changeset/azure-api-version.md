---
"@johnhenry/aimatey-backend": minor
---

`AzureOpenAIBackendAdapter` uses the API version `2024-10-21` when you set none, and no longer `2024-02-15-preview` (#508).

`2024-10-21` is the generally available version that Azure's reference documents. The old preview probably refuses `toolChoice: 'required'`. A stream now also reports its token usage, because the adapter asks for it from version `2024-09-01-preview` on. This was not tested against Azure, only with simulated answers.

To keep the old version, set it:

```ts
new AzureOpenAIBackendAdapter({ ...config, apiVersion: '2024-02-15-preview' });
```
