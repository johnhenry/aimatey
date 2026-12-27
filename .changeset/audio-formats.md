---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-backend": patch
"@johnhenry/aimatey-frontend": patch
---

`OpenAIBackendAdapter` sends audio of the type `audio/mpeg` as `mp3`, and `audio/x-wav` or `audio/wave` as `wav` (#529). It sent `mpeg` and `x-wav`, which the API refuses. The API takes no other formats, so for those the model gets a note, and the client a warning. That also goes for the backends that build on this adapter, and for another server behind its `baseURL`.

`GeminiBackendAdapter` sends each name of WAV as `audio/wav`. `OpenAIFrontendAdapter` uses the same names in answers.

New in `aimatey-utils`: `audioFormat(mediaType)`, which returns `'mp3'`, `'wav'` or `undefined`.
