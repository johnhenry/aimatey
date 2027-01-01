---
'@johnhenry/aimatey-native-laya': patch
---

The `/js` backend now asks for `@johnhenry/laya` 0.4 instead of 0.3. laya 0.4 has the same API and needs Node 26 or newer, as this package does. Update both together: `npm install @johnhenry/aimatey-native-laya @johnhenry/laya@^0.4.0`. The ONNX backend is not affected.
