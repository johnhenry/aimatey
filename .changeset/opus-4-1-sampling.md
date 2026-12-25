---
'@johnhenry/aimatey-backend': patch
---

The Anthropic and AWS Bedrock adapters send only `temperature` to Claude Opus 4.1 when a request has both `temperature` and `top_p`, and add a warning, as they do for Claude 4.5 and 4.6. Anthropic's release notes say that Opus 4.1 accepts one of the two, not both.
