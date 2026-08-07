import type { CompileTarget } from '../config'

export const supportedCompileTargets = [
  'bun-darwin-arm64',
  'bun-darwin-x64',
  'bun-darwin-x64-baseline',
  'bun-linux-arm64',
  'bun-linux-arm64-musl',
  'bun-linux-x64',
  'bun-linux-x64-baseline',
  'bun-linux-x64-baseline-musl',
  'bun-linux-x64-modern',
  'bun-linux-x64-modern-musl',
  'bun-linux-x64-musl',
  'bun-windows-arm64',
  'bun-windows-x64',
  'bun-windows-x64-baseline',
  'bun-windows-x64-modern',
] as const satisfies readonly CompileTarget[]

const supportedTargetSet = new Set<string>(supportedCompileTargets)

export function parseCompileTarget(value: string): CompileTarget {
  if (supportedTargetSet.has(value)) return value as CompileTarget

  throw new Error(
    `Unsupported compile target: ${value}. Supported targets: ${supportedCompileTargets.join(', ')}`
  )
}

export function getExecutableFileName(name: string, target: CompileTarget): string {
  if (target.startsWith('bun-windows-') && !name.toLowerCase().endsWith('.exe')) {
    return `${name}.exe`
  }

  return name
}
