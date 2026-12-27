---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-utils": minor
---

Tools that Anthropic defines and the client runs go from an Anthropic client to the Anthropic backend (#554): bash, the text editor, memory, and computer and browser use, in any dated version and with all their settings. Calls and results keep their `toolset_name`, in streams too. As with other fields of Anthropic, they are sent only to Anthropic's own address, or with `clientFields: true`; other backends leave them out with a warning. Tools that Anthropic runs, such as web search, are still left out.

The Anthropic backend also takes the usage of a stream that has it only at its end, as some compatible servers do.
