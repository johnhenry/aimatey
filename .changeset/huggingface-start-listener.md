---
'@johnhenry/aimatey-backend': patch
---

`HuggingFaceBackendAdapter`: a consumer that stops a stream at the `start` chunk no longer leaves a listener on its signal.

0.11.0 fails on runtimes without `AbortSignal.any()`, such as the Edge runtime of Next.js, when a stream is given a signal; 0.12.0 has the fix, and a range of `^0.11.0` does not take it in.
