---
"@johnhenry/aimatey-react-nextjs": minor
---

`createStreamingResponse()` refuses a stream of objects with an error that names `createSSEResponse()`. Until now, the client got `[object Object]`, also with the example in its description, which passed the stream of a `Bridge` with any frontend. Bytes (`Uint8Array`, `Buffer`, `ArrayBuffer`) are sent as they are, and the type allows them. The example and the readme now show which function is for which stream.
