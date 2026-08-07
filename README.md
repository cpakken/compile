# bun-single-compile

Package a built fetch-handler application or SPA as a Bun single-file executable.

The target project owns its framework build. `bun-single-compile` consumes the emitted server and client artifacts, embeds static assets, and provides the Bun HTTP server, port fallback, terminal URLs, and network QR code.

## Configuration

Create `compile.config.ts` in the target project:

```ts
import { defineConfig } from 'bun-single-compile'

export default defineConfig({
  application: {
    kind: 'fetch',
    entry: 'dist/server/server.js',
    assets: 'dist/client',
  },
  executable: {
    name: 'my-application',
    outputDirectory: 'dist/bin',
    targets: ['bun-darwin-arm64', 'bun-windows-x64'],
  },
  runtime: {
    name: 'My Application',
    host: '0.0.0.0',
    port: 3000,
    fallbackPorts: { start: 3000, end: 3100 },
  },
})
```

For a Vite SPA, use the static output directory and HTML fallback:

```ts
export default defineConfig({
  application: {
    kind: 'spa',
    assets: 'dist',
    fallback: 'index.html',
  },
  executable: {
    name: 'my-spa',
  },
  runtime: {
    name: 'My SPA',
  },
})
```

## CLI

Build the target application first, then run:

```sh
bun run bun-single-compile
bun run bun-single-compile --target bun-darwin-arm64
bun run bun-single-compile --config ./deployment/compile.config.ts
```

`HOST` and `PORT` override the configured runtime defaults. Standalone executables do not load `.env` or `bunfig.toml` unless enabled explicitly in the executable configuration.

The regular unit suite does not compile a binary. Run `bun test:integration` to build and launch a native SPA fixture as a separate deployment smoke test.
