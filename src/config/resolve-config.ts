import path from 'node:path'
import { getHostCompileTarget } from '../targets'
import type {
  AssetConfig,
  BunSingleCompileConfig,
  CompileTarget,
  PortRange,
  WindowsExecutableConfig,
} from './types'

export interface ResolvedAssetConfig {
  directory: string
  routePrefix: string
  include: readonly string[]
  exclude: readonly string[]
  immutable: boolean | 'hashed'
}

export type ResolvedApplicationConfig =
  | {
      kind: 'fetch'
      entry: string
      assets?: ResolvedAssetConfig
      workers?: string
    }
  | {
      kind: 'spa'
      assets: ResolvedAssetConfig
      fallback: string
    }

export interface ResolvedExecutableConfig {
  name: string
  outputDirectory: string
  targets: readonly CompileTarget[]
  aot: boolean
  trim: boolean
  windows?: WindowsExecutableConfig
  autoloadDotenv: boolean
  autoloadBunfig: boolean
  minify: boolean
}

export interface ResolvedRuntimeConfig {
  name: string
  host: string
  port: number
  fallbackPorts?: PortRange
}

export interface ResolvedCompileConfig {
  projectDirectory: string
  application: ResolvedApplicationConfig
  executable: ResolvedExecutableConfig
  runtime: ResolvedRuntimeConfig
}

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3000
const DEFAULT_OUTPUT_DIRECTORY = 'dist/bin'
const DEFAULT_SPA_FALLBACK = 'index.html'

export function resolveCompileConfig(
  input: unknown,
  projectDirectory: string
): ResolvedCompileConfig {
  const config = readConfig(input)
  const absoluteProjectDirectory = path.resolve(projectDirectory)

  return {
    projectDirectory: absoluteProjectDirectory,
    application: resolveApplication(config.application, absoluteProjectDirectory),
    executable: resolveExecutable(config.executable, absoluteProjectDirectory),
    runtime: resolveRuntime(config.runtime),
  }
}

function readConfig(input: unknown): BunSingleCompileConfig {
  const config = readRecord(input, 'Compile configuration')
  return {
    application: readRecord(
      config.application,
      'application'
    ) as unknown as BunSingleCompileConfig['application'],
    executable: readRecord(
      config.executable,
      'executable'
    ) as unknown as BunSingleCompileConfig['executable'],
    runtime: readRecord(
      config.runtime,
      'runtime'
    ) as unknown as BunSingleCompileConfig['runtime'],
  }
}

function resolveApplication(
  input: BunSingleCompileConfig['application'],
  projectDirectory: string
): ResolvedApplicationConfig {
  if (input.kind === 'fetch') {
    return {
      kind: 'fetch',
      entry: resolveProjectPath(
        readNonEmptyString(input.entry, 'application.entry'),
        projectDirectory
      ),
      assets:
        input.assets === undefined
          ? undefined
          : resolveAssets(input.assets, projectDirectory, 'application.assets'),
      workers:
        input.workers === undefined
          ? undefined
          : resolveProjectPath(
              readNonEmptyString(input.workers, 'application.workers'),
              projectDirectory
            ),
    }
  }

  if (input.kind === 'spa') {
    return {
      kind: 'spa',
      assets: resolveAssets(input.assets, projectDirectory, 'application.assets'),
      fallback: normalizeRelativeAssetPath(input.fallback ?? DEFAULT_SPA_FALLBACK),
    }
  }

  throw new Error('application.kind must be either "fetch" or "spa".')
}

function resolveAssets(
  input: string | AssetConfig,
  projectDirectory: string,
  label: string
): ResolvedAssetConfig {
  const config: AssetConfig =
    typeof input === 'string'
      ? { directory: input }
      : (readRecord(input, label) as unknown as AssetConfig)

  return {
    directory: resolveProjectPath(
      readNonEmptyString(config.directory, `${label}.directory`),
      projectDirectory
    ),
    routePrefix: normalizeRoutePrefix(config.routePrefix ?? '/'),
    include: readStringArray(config.include ?? ['**/*'], `${label}.include`),
    exclude: readStringArray(config.exclude ?? [], `${label}.exclude`),
    immutable: readImmutablePolicy(config.immutable ?? 'hashed', `${label}.immutable`),
  }
}

function resolveExecutable(
  input: BunSingleCompileConfig['executable'],
  projectDirectory: string
): ResolvedExecutableConfig {
  const name = readNonEmptyString(input.name, 'executable.name')
  if (name !== path.basename(name) || name.includes('\\')) {
    throw new Error('executable.name must be a file name without directory segments.')
  }

  const targets = input.targets ?? [getHostCompileTarget()]
  if (!Array.isArray(targets)) {
    throw new Error('executable.targets must be an array of compile targets.')
  }
  if (targets.length === 0) {
    throw new Error('executable.targets must contain at least one target.')
  }

  return {
    name,
    outputDirectory: resolveProjectPath(
      readNonEmptyString(
        input.outputDirectory ?? DEFAULT_OUTPUT_DIRECTORY,
        'executable.outputDirectory'
      ),
      projectDirectory
    ),
    targets: targets.map(
      (target) => readNonEmptyString(target, 'executable.targets') as CompileTarget
    ),
    aot: readBoolean(input.aot ?? false, 'executable.aot'),
    trim: readBoolean(input.trim ?? false, 'executable.trim'),
    windows: resolveWindowsConfig(input.windows, projectDirectory),
    autoloadDotenv: readBoolean(input.autoloadDotenv ?? false, 'executable.autoloadDotenv'),
    autoloadBunfig: readBoolean(input.autoloadBunfig ?? false, 'executable.autoloadBunfig'),
    minify: readBoolean(input.minify ?? false, 'executable.minify'),
  }
}

function resolveWindowsConfig(
  input: unknown,
  projectDirectory: string
): WindowsExecutableConfig | undefined {
  if (input === undefined) return undefined
  const record = readRecord(input, 'executable.windows')
  const resolved: WindowsExecutableConfig = {}

  if (record.hideConsole !== undefined) {
    resolved.hideConsole = readBoolean(record.hideConsole, 'executable.windows.hideConsole')
  }
  if (record.icon !== undefined) {
    resolved.icon = resolveProjectPath(
      readNonEmptyString(record.icon, 'executable.windows.icon'),
      projectDirectory
    )
  }
  for (const field of ['title', 'publisher', 'version', 'description', 'copyright'] as const) {
    if (record[field] !== undefined) {
      resolved[field] = readNonEmptyString(record[field], `executable.windows.${field}`)
    }
  }

  return Object.keys(resolved).length > 0 ? resolved : undefined
}

function resolveRuntime(input: BunSingleCompileConfig['runtime']): ResolvedRuntimeConfig {
  const fallbackPorts = input.fallbackPorts
    ? {
        start: readPort(input.fallbackPorts.start, 'runtime.fallbackPorts.start'),
        end: readPort(input.fallbackPorts.end, 'runtime.fallbackPorts.end'),
      }
    : undefined

  if (fallbackPorts && fallbackPorts.start > fallbackPorts.end) {
    throw new Error('runtime.fallbackPorts.start must be less than or equal to its end.')
  }

  return {
    name: readNonEmptyString(input.name, 'runtime.name'),
    host: readNonEmptyString(input.host ?? DEFAULT_HOST, 'runtime.host'),
    port: readPort(input.port ?? DEFAULT_PORT, 'runtime.port'),
    fallbackPorts,
  }
}

function resolveProjectPath(value: string, projectDirectory: string): string {
  return path.resolve(projectDirectory, value)
}

function normalizeRoutePrefix(value: string): string {
  const prefix = readNonEmptyString(value, 'asset route prefix').replace(/^\/+|\/+$/g, '')
  return prefix ? `/${prefix}` : '/'
}

function normalizeRelativeAssetPath(value: string): string {
  const normalized = readNonEmptyString(value, 'application.fallback')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')

  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new Error('application.fallback must stay inside the assets directory.')
  }

  return normalized
}

function readImmutablePolicy(value: unknown, label: string): boolean | 'hashed' {
  if (typeof value === 'boolean' || value === 'hashed') return value
  throw new Error(`${label} must be true, false, or "hashed".`)
}

function readStringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array of strings.`)
  return value.map((entry, index) => readNonEmptyString(entry, `${label}[${String(index)}]`))
}

function readPort(value: unknown, label: string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65_535) {
    return value
  }

  throw new Error(`${label} must be a whole number from 1 to 65535.`)
}

function readBoolean(value: unknown, label: string): boolean {
  if (typeof value === 'boolean') return value
  throw new Error(`${label} must be a boolean.`)
}

function readNonEmptyString(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} must be a non-empty string.`)
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  throw new Error(`${label} must be an object.`)
}
