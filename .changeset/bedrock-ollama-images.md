---
"@johnhenry/aimatey-backend": minor
---

Images reach more models:

- Ollama gets PNG, JPEG and WebP images in `images`, for its models with vision (#505). Before, the model got a note such as `[Image: attachment (image/png)]`. A GIF, an image by URL and one in the result of a tool are still a note, with a warning. A model without vision may refuse a request with an image. `capabilities.multiModal` is now `true`.
- Claude and Amazon Nova on Bedrock get the images in the results of tools (#504). Other models there still get a note, with a warning.
