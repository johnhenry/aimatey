---
"@johnhenry/aimatey-backend": patch
---

`AWSBedrockBackendAdapter` sends an image with its own format (#504): `png`, `jpeg`, `gif` or `webp`, from the media type. Before, each image was sent as `png`. An image of another type becomes a note, with a `content-type-unsupported` warning.
