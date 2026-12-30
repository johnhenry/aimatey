---
"@johnhenry/aimatey-http-core": patch
"@johnhenry/aimatey-http": patch
---

An `onError` that only sets a status below 400, such as `res.status(200)`, and sends nothing no longer leaves the request without an answer in Node.js and Express. With every server, the client gets the built-in answer with the status of the error and a general text. A status of 300 to 399 with a `Location` header is still sent as a redirect. An `onError` that sets the status 200 and answers later must return a promise that waits for its answer.
