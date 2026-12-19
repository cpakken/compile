# Design

## Vision & Boundaries

- Framework-agnostic packager: consumes built artifacts via a generic fetch handler (`default` export or `{ fetch }`) or SPA static directory, never framework plugins or app dependencies.
- Strict compile/runtime split: nothing in `src/cli.ts` or `src/compiler/` may be imported by `src/runtime/`. Runtime code must execute without a source checkout, `node_modules`, or Bun installed on the target machine.
- Migrations stay owned by the target app through `runtimeLifecycle`; this package owns only the interactive confirmation, verified `VACUUM INTO` snapshot, and rollback swap.

## JIT vs AOT Architecture

- **Opt-in AOT (`executable.aot`, default `false`):** apps opt in once smoke-tested on their target platform, keeping `--no-aot --target bun-windows-x64` available as a cross-compile escape hatch from macOS.
- **No silent fallback to JIT:** under AOT, every target must match the host platform (`isHostCompileTarget`). Failing fast prevents a build machine mismatch from silently shipping a JIT binary when AOT was requested.
- **One asset path for JIT and AOT:** `generateStagingFiles` copies discovered assets into `<staging>/embedded/files/**` and writes `<staging>/embedded/manifest.json` with forward-slash `file` keys, then passes `<staging>/embedded` via `compile.assets`. Staging beside `entry.gen.ts` makes JIT (flat `/$bunfs/root`) and AOT (on-disk relative layout) both resolve to `path.join(import.meta.dir, 'embedded')` without naming any asset file in generated code—avoiding both the generated multi-import module and AOT compiling browser bundles.
- **Workers diverge by mode:**
  - **JIT:** flattens modules to the root, so workers declared in `bun-workers.json` are copied to root-level filenames beside `entry.gen.ts` and passed as extra `entrypoints`.
  - **AOT:** preserves the on-disk module graph and follows literal `new Worker(new URL(...))` specifiers (such as `bun-worker`'s built output) directly; no worker staging or extra entrypoints are passed.
- **Build diagnostics:** `Bun.build` logs are always surfaced (note: Bun's runtime `BuildMessage` emits `level: "warn"`, not `"warning"`). Under AOT, unresolved worker/module warnings (`TS100082`, `TS100168`, `TS100169`) remove the output binary and fail the build rather than shipping a binary that throws at runtime.
- **`--trim` (`executable.trim`):** supported in both modes. Yields major size reductions in JIT by dropping CLI tools; under AOT, libraries using `new Function` (such as Zod 4 or auth bundles) limit what Bun can prune.

## Windows Watchpoints

- **Virtual filesystem paths:** Bun mounts embedded assets under `B:\~BUN\root` on Windows. Manifest `file` keys stay forward-slash (`/`), and `loadEmbeddedAssets` splits on `'/'` before `path.join` so native separators are built consistently.
- **Staging location:** temporary staging directories are created inside `projectDirectory` (or `outputDirectory` for `--debug`), never `os.tmpdir()`, to avoid cross-drive relative path failures on Windows.
- **Explicit `.env` autoloading:** Bun AOT disables `.env` autoloading by default. `autoloadDotenv` and `autoloadBunfig` are always passed explicitly to `Bun.build` so apps opting into `.env` work identically in JIT and AOT.
- **Console visibility:** never enable `windows.hideConsole` by default—the startup URLs, QR code, and interactive migration prompt require a visible console. `waitForFatalErrorAcknowledgement` pauses an interactive Windows console after startup errors, though an uncatchable internal AOT abort will still close the window.
- **PE metadata:** `executable.windows` (`icon`, `title`, `publisher`, `version`, `description`, `copyright`) is passed only for `bun-windows-*` targets. Bun only embeds PE resources when compiling natively on Windows; cross-compiling from macOS/Linux emits a warning.

## Verification

- **Routine checks (fast, no native compile):** `bun run typecheck`, `bun run lint`, `bun test`.
- **End-to-end native verification:** `bun run test:integration` builds and runs real executables in both JIT and AOT modes ([spa.integration.ts](../test/integration/spa.integration.ts) covers JIT, JIT+trim, AOT, AOT+trim, and non-host AOT rejection; [fetch-lifecycle.integration.ts](../test/integration/fetch-lifecycle.integration.ts) covers fetch handlers, static assets, workers, `runtimeLifecycle`, `.env` autoloading, `X-Forwarded-For`, and AOT `TS100082` failure).
- **Formatting & context:** `bun fmt --doctor` verifies `bunfig.toml`; run `context-check.py` after editing docs or moving linked files.
