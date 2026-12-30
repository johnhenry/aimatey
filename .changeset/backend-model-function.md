---
"@johnhenry/aimatey-backend": patch
---

The backends have no private method `resolveModel()` any more, so a subclass of `OpenAIBackendAdapter` or another backend can have a method of its own with that name. Since 0.20.1, that was a type error in TypeScript, and in JavaScript it replaced the one of the backend.
