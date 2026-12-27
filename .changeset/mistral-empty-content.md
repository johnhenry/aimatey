---
"@johnhenry/aimatey-frontend": patch
"@johnhenry/aimatey-cli": patch
"@johnhenry/aimatey-core": patch
---

`MistralFrontendAdapter` takes a message whose `content` is `null` or missing as one without text, like `OpenAIFrontendAdapter`; the provider then decides (#543). A part of `content` that is no object, and an `image_url` or `document_url` without a URL, throw an `AdapterConversionError` that names the field. With `aimatey proxy --format mistral` that is a 400; all of these were a 500.

When a backend throws a text and no `Error`, the bridge no longer says that a middleware failed.
