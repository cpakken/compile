# Project Rules

## Scope

- Keep this package independent of application frameworks. Consume built applications through the generic fetch-handler or SPA contracts.
- Build-time CLI and compiler modules must not be imported by the generated executable runtime.
- Runtime features must work without a source checkout, `node_modules`, or Bun installed beside the executable.

## Tooling

- Use `bun` and `bunx` instead of `npm` and `npx`.
- Use `bun test:ai` instead of `bun test`.
- Use `bun lint` and `bun typecheck` for linting and type checking.
- Do not run the formatter unless explicitly asked.

## Testing

- Test stable project-owned configuration, asset serving, and compiler behavior.
- Keep expensive native executable smoke tests separate from the normal unit test suite.
