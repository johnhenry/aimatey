---
"@johnhenry/aimatey-backend": patch
---

The Bedrock backend encodes a `/` in a model id also when another part of the id is encoded already, so that the id is always one segment of the address.
