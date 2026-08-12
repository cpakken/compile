# bun-single-compile

Package a built fetch-handler application or SPA as a Bun single-file executable.

The target project owns its framework build. `bun-single-compile` consumes the emitted server and client artifacts, embeds static assets, and provides the Bun HTTP server, port fallback, terminal URLs, and network QR code.

An optional local control plane adds IP approval and verified backups without coupling the compiler to TanStack Start, React, Drizzle, or an application's data model.

## Development harness

Run `bun dev` in this repository to start a simple Hello World fetch application through the real runtime, the local control API, and the Vite-powered control SPA. The terminal prints the public and tokenized control URLs. A sample pending request is added to the development-only control state on first run so the approval workflow can be exercised immediately.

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
  control: {
    port: 3101,
    stateDirectory: '.bun-single-compile',
    access: { mode: 'deny-by-default' },
    backup: {
      destination: 'backups',
      intervalMinutes: 360,
      retain: 30,
      resources: [
        { id: 'database', kind: 'sqlite', path: 'data/app.sqlite' },
        { id: 'documents', kind: 'directory', path: 'data/documents' },
      ],
    },
  },
})
```

Runtime data paths are resolved from the executable's working directory. Only declared resources are included; the compiler does not scan a parent data directory or infer application files.

Set `control: false` (or omit `control`) to produce a control-free executable. That build does not include the control SPA, local control server, access policy, backup commands, control database, or resource monitoring code.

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

## Local control plane

When `control` is configured, the executable starts a second server bound only to `127.0.0.1`. Its exact URL, including a persistent administrator token in the URL fragment, is printed in the terminal. The token is kept out of HTTP request URLs and is sent to the control API as a bearer token.

The public application still listens on its configured host. Access mode may be `off`, `allow-by-default`, or `deny-by-default`. Exact-address `allow` and `deny` rules override that default, while loopback requests are always allowed. Other clients are identified from Bun's socket address; forwarded IP headers are not trusted. A denied client receives an isolated request form and can be approved or denied in the local control panel.

The control database is stored separately at `<stateDirectory>/control.sqlite`. It owns access requests, address rules, the administrator token, and backup run history; it is not part of the application's declared dataset.

The control SPA uses one WebSocket authorized by a short-lived, single-use ticket. Access changes and one-second resource samples arrive over that connection, with polling as a fallback when it is unavailable. The Resources page shows application and host uptime, CPU and memory use, disk capacity, total public-listener requests, and requests per second. Its 15-minute chart history is held in memory and starts fresh with the executable; it does not collect network-throughput data.

## Backups and recovery

Backup resources may be SQLite databases, directories, or regular files. SQLite snapshots use `VACUUM INTO`; directories and files reject symbolic links. Every backup contains a manifest with byte sizes and SHA-256 hashes and is verified before it becomes visible. Retention runs after successful creation.

Backups can run from the local panel or on the configured interval. Restore is intentionally offline:

```sh
./my-application backup create
./my-application backup list
./my-application backup verify <backup-id>
./my-application backup restore <backup-id>
```

Restore first verifies the backup, stages all resources, then swaps the complete declared dataset. Existing data is retained beside each restored resource. If a target lifecycle migration or data verification fails, the executable restores the previous dataset automatically.

## Target lifecycle hooks

A fetch target may export `runtimeLifecycle` beside its default handler:

```ts
export const runtimeLifecycle = {
  migrate: migrateApplicationDatabase,
  verifyData: verifyApplicationData,
  close: closeApplicationDatabase,
}
```

The executable loads the target and runs `migrate` and `verifyData` before opening either application listener. It also runs them after an offline restore, then calls the optional `close` hook so database handles are released before the offline process exits or rolls back. Migration ownership stays with the target application, so Drizzle SQL or another migration representation can be embedded by that target without becoming a dependency of `bun-single-compile`.

The regular unit suite does not compile a binary. Run `bun test:integration` to build and launch a native SPA fixture as a separate deployment smoke test.
