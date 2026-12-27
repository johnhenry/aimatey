---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-utils": minor
---

An Anthropic client gets the citations of an answer from the Anthropic backend (#575), plain and in a stream, where each text is a block of its own then, as the API has it. When the client sends the answer back with the next request, they go along. Before, the answer came without them.

In the IR they are in `providerMetadata.anthropic.citations` of a text block, and a stream has them in `metadata` chunks. The content of an answer with one text is a list and not a string if that text has citations. Other clients and providers get the text as before. `mapContentText()` of `aimatey-utils`, which the redaction of the validation middleware uses, changes the quotes in citations too. With `transformText` of the `Bridge`, an answer has no citations, as they quote the text from before.
