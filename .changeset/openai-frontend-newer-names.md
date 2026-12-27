---
"@johnhenry/aimatey-frontend": patch
---

Requests that the APIs take, and that the frontends refused or cut:

- `OpenAIFrontendAdapter` takes `max_completion_tokens` and the role `developer`, the newer names of `max_tokens` and `system`. Before, the limit was left out, and a request with that role was refused.
- `OpenAIFrontendAdapter` takes `refusal` parts as text, and `file` parts with `file_data` as documents. For a file by `file_id`, tools of the type `custom` and other unknown parts, the error now names them. It spoke of a missing `image_url`.
- `MistralFrontendAdapter` takes `image_url` blocks, with the URL as a string or in an object, and `document_url` blocks.
- `OllamaFrontendAdapter` takes a `num_predict` of 0 or less as no limit. It refused the request.
