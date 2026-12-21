---
'@johnhenry/aimatey-middleware': minor
---

The OpenTelemetry middleware now works with the OpenTelemetry JS SDK 2.x as well as 1.30+. The optional peer ranges widen to `@opentelemetry/sdk-trace-base` and `@opentelemetry/resources` `^1.30.0 || ^2.0.0` and `@opentelemetry/exporter-trace-otlp-http` `^0.200.0 || ^0.223.0`. Span processors are now passed to the provider constructor (SDK 2.x removed `addSpanProcessor`), and the resource is built with `resourceFromAttributes` when it exists. The 1.x versions are still supported; SDK 3.x (which replaces `sdk-trace-base` with `sdk-trace`) is not.
