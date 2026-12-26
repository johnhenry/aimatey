# @johnhenry/aimatey-errors

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-errors.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-errors)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-errors.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.errors@0.2.1`.

Error classes and error handling utilities

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-errors
```

## Exports

- `AdapterError`
- `AuthenticationError`
- `RateLimitError`
- `ValidationError`
- `ProviderError`
- `NetworkError`
- `ErrorCode`
- `toUserMessage`, `DEFAULT_USER_MESSAGES`, `GENERIC_USER_MESSAGE` - end-user-safe text (`message` is for developers; show `userMessage` / `toUserMessage(error)`)

## Usage

```typescript
import { AdapterError, AuthenticationError, RateLimitError, ValidationError, ProviderError, NetworkError, ErrorCode } from '@johnhenry/aimatey-errors';
```

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
