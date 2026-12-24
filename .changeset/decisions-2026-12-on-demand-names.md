---
'@johnhenry/aimatey-tool-protocols': patch
---

In on-demand mode (`codeProtocol({ onDemandThreshold })`), the prompt says how to call a tool whose name is not a JavaScript identifier (`tools["mail.send-now"]({...})`) when there is such a tool. Otherwise the prompt is unchanged (#246).
