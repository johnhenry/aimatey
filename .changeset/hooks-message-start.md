---
"@johnhenry/aimatey-react-core": patch
---

The hooks take `{ "type": "message_start" }` for Anthropic's format only if its `message` has the type `message`, as it always has there. A complete answer of a server that uses the same name with another end is no longer reported as cut off.
