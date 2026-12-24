---
'@johnhenry/aimatey-types': minor
'@johnhenry/aimatey-tool-protocols': minor
'@johnhenry/aimatey-testing': patch
---

`IRMessage` takes an optional `trust` label (`'user' | 'tool' | 'third-party'`, exported as `MessageTrust`) that says where the text came from. The `text` and `code` tool protocols set `trust: 'tool'` on the messages they send back with `role: 'user'`, so middleware can tell tool output from the user's own words. The label is carried only: no adapter sends it to a provider, and prompts do not change. The replay backend ignores it, so existing cassettes still match. The caching middleware's default key covers whole messages, so cached entries for the later steps of a `text` or `code` tool loop miss once after the upgrade (#275).
