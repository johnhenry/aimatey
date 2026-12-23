---
'@johnhenry/aimatey-cli': patch
'@johnhenry/aimatey': patch
'@johnhenry/aimatey-native-apple': patch
'@johnhenry/aimatey-tool-protocols': patch
---

- cli: `ai-matey --version` and `--help` report the package version instead of 0.0.0.
- aimatey: `VERSION` matches the package version; the published `repository` field points at `johnhenry/aimatey`.
- native-apple: builds and type-checks when `@johnhenry/apple-foundation-models` is installed (#280).
- tool-protocols: the optional `@johnhenry/andbox` peer is now `>=0.1.0`.
