---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-backend": patch
"@johnhenry/aimatey-frontend": patch
---

`OpenAIBackendAdapter` sends audio of the type `audio/mpeg` as `mp3`, and `audio/x-wav` or `audio/wave` as `wav` (#529). It sent `mpeg` and `x-wav`, which the API refuses. The API takes no other formats, so for those the model gets a note, and the client a warning. Another server behind `baseURL` still gets them, as some take more: `audio/ogg` as `ogg`, `audio/x-flac` as `flac`, `audio/mp4` as `m4a`.

`GeminiBackendAdapter` sends each name of WAV as `audio/wav`. `OpenAIFrontendAdapter` uses the same names in answers.

New in `aimatey-utils`: `audioFormat(mediaType)`, which returns `'mp3'`, `'wav'` or `undefined`.
