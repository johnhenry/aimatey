---
"@johnhenry/aimatey-react-nextjs": minor
---

`createChatHandler()`: if `onError` returns nothing, for example because it only logs, the browser gets the same answer as without it. Until now, the request failed. The type allows that now.
