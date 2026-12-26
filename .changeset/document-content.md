---
"@johnhenry/aimatey-utils": patch
---

`Bridge` accepts messages with documents, audio and video (#501). Its check of a request knew only text, images, tool calls and results, and refused the other content types of the IR with "Invalid content block type".
