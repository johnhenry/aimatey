---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": patch
---

Tools work with `AWSBedrockBackendAdapter` (#491). `tools` and `toolChoice` are sent as `toolConfig`, calls and results as `toolUse` and `toolResult`, and the calls of the model come back as `tool_use`, streamed too, with the finish reason `tool_calls`. `capabilities.tools` is `true`. Before, the tools were dropped without a warning, the calls of the model too, and the calls and results of a conversation went out as the JSON of our own format.

A request without tools, or with `toolChoice: 'none'`, has no `toolConfig`. The calls and results in its messages are then written as text. Some models of Bedrock have no tools, or only without streaming, and most of the Claude models refuse the choices `required` and a named tool: AWS answers with an error then.

The catalog says that the Claude models of `aws-bedrock` have tools.
