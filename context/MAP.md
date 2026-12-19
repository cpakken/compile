# Project Map

`bun-single-compile` packages a built fetch-handler application or SPA into a standalone Bun single-file executable (JIT or AOT) with embedded static assets, worker support, port fallback, terminal QR output, and pre-migration SQLite snapshots.

- **Runtime & Toolchain:** Bun `>= 1.5.0` (`bun check`, `bun lint`, `bun fmt`, `bun test`, `Bun.build` with `compile`)
- **CLI & Config:** [src/cli.ts](../src/cli.ts), [src/config/resolve-config.ts](../src/config/resolve-config.ts), [src/targets.ts](../src/targets.ts)
- **Compiler & Staging:** [src/compiler/compile-project.ts](../src/compiler/compile-project.ts), [src/compiler/staging.ts](../src/compiler/staging.ts), [src/compiler/discover-assets.ts](../src/compiler/discover-assets.ts), [src/compiler/worker-manifest.ts](../src/compiler/worker-manifest.ts)
- **Standalone Runtime:** [src/runtime/start.ts](../src/runtime/start.ts), [src/runtime/assets.ts](../src/runtime/assets.ts), [src/runtime/lifecycle.ts](../src/runtime/lifecycle.ts), [src/runtime/sqlite-snapshot.ts](../src/runtime/sqlite-snapshot.ts)

## Context Docs

- [DESIGN.md](DESIGN.md) — Read before changing build modes (JIT vs AOT, `--trim`), asset/worker staging, Windows packaging, or verification.
- [README.md](../README.md) — Consumer-facing configuration, CLI flags, and `runtimeLifecycle` contract.
