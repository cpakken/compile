# bun-single-compile

Package a built fetch-handler application or SPA as a Bun single-file executable.

The target project owns its framework build. `bun-single-compile` consumes the emitted server and client artifacts, embeds static assets, and provides the Bun HTTP server, port fallback, terminal URLs, network QR code, and pre-migration SQLite snapshots.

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
    aot: false,
    trim: false,
    windows: {
      icon: 'assets/app.ico',
      title: 'My Application',
      publisher: 'My Organization',
      version: '1.0.0.0',
      description: 'Standalone server executable',
      copyright: 'Copyright 2026',
    },
  },
  runtime: {
    name: 'My Application',
    host: '0.0.0.0',
    port: 3000,
    fallbackPorts: { start: 3000, end: 3100 },
  },
})
```

### Build modes (`aot` and `trim`)

- **JIT (default, `aot: false`):** bundles JavaScript into a standalone Bun executable. Supports cross-compilation across all supported `targets`.
- **AOT (`aot: true` or `--aot`):** compiles JavaScript/TypeScript to machine code via Bun's ahead-of-time compiler. Every target must match the host platform (no silent fallback to JIT). Worker/module resolution warnings (`TS100082`, `TS100168`, `TS100169`) fail the build instead of producing a broken binary.
- **Trim (`trim: true` or `--trim`):** removes unused Bun and Node.js APIs from the executable in both JIT and AOT modes.
- **Windows metadata (`executable.windows`):** applies to Windows targets. PE resources (`icon`, `title`, `publisher`, `version`, `description`, `copyright`) are embedded only when building natively on Windows. `hideConsole` is left unset by default because startup URLs, the QR code, and the migration confirmation prompt need the console.

### Workers

Fetch builds may provide a versioned worker manifest generated beside the server output:

```json
{
  "version": 1,
  "workers": {
    "pdf": "assets/pdf-worker-D8kx2.js"
  }
}
```

In JIT mode, the compiler validates each manifest entry, stages a root copy beside the generated entry, and passes it to Bun as an additional executable entrypoint. In AOT mode, no worker entries are staged because Bun follows literal `new Worker(new URL(...))` specifiers directly on disk.

Runtime data paths are resolved from the executable's working directory. Only declared resources are included; the compiler does not scan a parent data directory or infer application files.

For compiler or embedded-module resolution problems, pass `--debug`. The compiler creates a separate `.debug` executable, prints runtime information when it starts, prints the resolved application and worker entrypoints, retains its staging directory, and writes one `*.diagnostics.json` file per target with the Bun revision, worker hashes, build logs, and metafile. These diagnostic files contain absolute local paths and are intended for local troubleshooting only.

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
bun run bun-single-compile --aot --trim
bun run bun-single-compile --no-aot --target bun-windows-x64
bun run bun-single-compile --config ./deployment/compile.config.ts
```

`HOST` and `PORT` override the configured runtime defaults. Standalone executables do not load `.env` or `bunfig.toml` unless enabled explicitly in `executable.autoloadDotenv` / `executable.autoloadBunfig` (passed explicitly to Bun so `.env` loading works in AOT mode too).

On Windows, a fatal runtime error in an interactive console waits for Enter before exiting so the error remains visible when the executable is launched directly. Non-interactive launches still exit immediately with status 1.

Before a request reaches the application handler, the runtime replaces `X-Forwarded-For` with the client address reported by Bun's listening socket. A client-provided value is never preserved, and the header is removed when the socket address is unavailable. This represents the direct peer; an executable placed behind a reverse proxy therefore sees the proxy address unless explicit trusted proxy support is added.

## Target lifecycle hooks

A fetch target may export `runtimeLifecycle` beside its default handler. The target inspects and applies its own migration format; the standalone runtime owns confirmation and a verified SQLite snapshot before it allows an existing database to be changed.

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

`migration.inspect` returns `current`, `uninitialized`, `pending`, or `incompatible`. A new database is initialized automatically. An existing database with pending migrations is shown to the user and requires confirmation in an interactive terminal. Once accepted, the runtime snapshots the declared SQLite database with `VACUUM INTO`, verifies the snapshot, and only then calls `migration.apply` and `migration.verify`. Declining exits cleanly without changing the database. A non-interactive launch that requires confirmation exits with an actionable error.

If `migration.apply` or `migration.verify` fails after that snapshot, the runtime calls `close`, moves the failed database and its `-wal`, `-shm`, and `-journal` sidecars aside as `<database>.failed-migration-<timestamp>`, restores the snapshot, and exits with the original error as the cause. The database is therefore never left half-migrated, whether or not the application's migrations are transactional. If the restore itself fails, the files are moved back and the error names the backup to restore manually. `close` runs at most once, so the runtime's own cleanup after a restore is a no-op.

`checkHealth` runs before the listener opens and returns `warning` or `error` diagnostics. Warnings are printed without preventing startup; errors stop startup. Migration ownership stays with the target application, so Drizzle SQL or another migration representation can be embedded by that target without becoming a dependency of `bun-single-compile`.

## Verification

- `bun test` runs the fast unit suite without compiling native binaries.
- `bun test:integration` compiles and executes native SPA and fetch-lifecycle binaries in both JIT and AOT modes (including `--trim`, workers, `.env` autoloading, and AOT diagnostic failure checks).
- `bun run typecheck` and `bun run lint` run Bun 1.5's native checker and linter.
