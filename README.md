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
    workers: 'dist/server/bun-workers.json',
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

Fetch builds may provide a versioned worker manifest generated beside the server output:

```json
{
  "version": 1,
  "workers": {
    "pdf": "assets/pdf-worker-D8kx2.js"
  }
}
```

Worker paths are relative to the manifest and must identify standalone worker chunks emitted by the
application build. The compiler validates each file, stages it at the root-level name referenced by
the application, and passes it to Bun as an additional executable entrypoint. The application build
remains responsible for emitting the worker chunks and referencing their final URLs.

Runtime data paths are resolved from the executable's working directory. Only declared resources are included; the compiler does not scan a parent data directory or infer application files.

For compiler or embedded-module resolution problems, pass `--debug`. The compiler creates a separate
`.debug` executable, prints runtime information when it starts, prints the resolved application and
worker entrypoints, retains its staging directory, and writes one `*.diagnostics.json` file per
target with the Bun revision, worker hashes, and build metafile. These diagnostic files contain
absolute local paths and are intended for local troubleshooting only.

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

On Windows, a fatal runtime error in an interactive console waits for Enter before exiting so the
error remains visible when the executable is launched directly. Non-interactive launches still exit
immediately with status 1.

Before a request reaches the application handler, the runtime replaces `X-Forwarded-For` with the
client address reported by Bun's listening socket. A client-provided value is never preserved, and
the header is removed when the socket address is unavailable. This represents the direct peer; an
executable placed behind a reverse proxy therefore sees the proxy address unless explicit trusted
proxy support is added.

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

A fetch target may export `runtimeLifecycle` beside its default handler. The target inspects and
applies its own migration format; the standalone runtime owns confirmation and a verified SQLite
snapshot before it allows an existing database to be changed.

```ts
import type { RuntimeLifecycle } from 'bun-single-compile'

export const runtimeLifecycle = {
  migration: {
    inspect: inspectApplicationMigrations,
    apply: migrateApplicationDatabase,
    verify: verifyApplicationDatabase,
    backup: {
      kind: 'sqlite',
      path: 'data/app.sqlite',
      destination: 'data/migration-backups',
    },
  },
  checkHealth: checkApplicationHealth,
  close: closeApplicationDatabase,
} satisfies RuntimeLifecycle
```

`migration.inspect` returns `current`, `uninitialized`, `pending`, or `incompatible`. A new database
is initialized automatically. An existing database with pending migrations is shown to the user and
requires confirmation in an interactive terminal. Once accepted, the runtime snapshots the declared
SQLite database with `VACUUM INTO`, verifies the snapshot, and only then calls `migration.apply` and
`migration.verify`. Declining exits cleanly without changing the database. A non-interactive launch
that requires confirmation exits with an actionable error.

If `migration.apply` or `migration.verify` fails after that snapshot, the runtime calls `close`, moves
the failed database and its `-wal`, `-shm`, and `-journal` sidecars aside as
`<database>.failed-migration-<timestamp>`, restores the snapshot, and exits with the original error as
the cause. The database is therefore never left half-migrated, whether or not the application's
migrations are transactional. If the restore itself fails, the files are moved back and the error
names the backup to restore manually. `close` runs at most once, so the runtime's own cleanup after a
restore is a no-op.

`checkHealth` runs before the listener opens and returns `warning` or `error` diagnostics. Warnings
are printed without preventing startup; errors stop startup. Migration ownership stays with the
target application, so Drizzle SQL or another migration representation can be embedded by that
target without becoming a dependency of `bun-single-compile`.

After an offline restore, pending migrations run without another prompt because the restore command
was explicit and the restore manager already owns a verified rollback point. The optional `close`
hook releases application resources before that offline process exits or rolls back.

The regular unit suite does not compile a binary. Run `bun test:integration` to build and launch a native SPA fixture as a separate deployment smoke test.
