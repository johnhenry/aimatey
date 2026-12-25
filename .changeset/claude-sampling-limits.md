---
'@johnhenry/aimatey-backend': patch
---

The AWS Bedrock adapter no longer sends `temperature` or `topP` to Claude 4.7 and later, which reject them. It leaves them out and adds the same warning as the Anthropic adapter, to the response of `execute` and to the `start` chunk of `executeStream` (#349).

Claude 4.5 and 4.6 answer HTTP 400 when a request has both `temperature` and `top_p`. The Anthropic and Bedrock adapters now send `temperature` and leave out `top_p` in that case, with a warning. A request with only one of them is sent as before.
