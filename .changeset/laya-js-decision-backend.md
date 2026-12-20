---
'@johnhenry/aimatey-native-laya': minor
---

Add `LayaJsBackendAdapter` on the new `@johnhenry/aimatey-native-laya/js` subpath: a second Laya decision backend that runs through `@johnhenry/laya` (laya-js) on MLX, WebGPU or CPU, including in a browser. `@johnhenry/laya` is an optional peer dependency, loaded on first use; a `load` function, a `LayaAgent` or a laya-js `Router` can be passed in instead. The existing ONNX `LayaBackendAdapter` is unchanged.
