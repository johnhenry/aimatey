---
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
---

**Upgrade note: an `onError` that answers later has to return a promise that waits for its answer.**

```typescript
// Before
onError: (error, req, res) => {
  save(error).then(() => {
    res.status(500);
    res.send({ error: 'Sorry' });
  });
};

// Now
onError: async (error, req, res) => {
  await save(error);
  res.status(500);
  res.send({ error: 'Sorry' });
};
```

`return save(error).then(...)` works too. Otherwise the client gets the built-in answer, and the later one is lost. If it is written to the response of the server directly, for example with `res.raw` taken only then, it fails with an error, which can end a Node.js process if nobody catches it.

The reason: an `onError` that only logs no longer leaves the request without an answer.

- If `onError` sends nothing, the client gets the built-in answer. If it only sets a status of 400 or higher, that answer has this status and a general text.
- An `onError` that uses the response of the server, with `res.raw` or directly, has to answer itself, as before. The handler sends nothing beside it, so one that takes `res.raw` only to log still leaves the request without an answer. One case is not noticed: Fastify with an async `onSend` hook, when `onError` sends a stream with the `reply` of the route, not with `res.raw`, and sets no status and no content type.
- A response object of your own needs the new method `watch()` for this. Without it, all is as before.
