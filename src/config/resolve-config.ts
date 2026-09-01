import path from 'node:path'
import type {
  AssetConfig,
  AccessControlMode,
  BackupConfig,
  BunSingleCompileConfig,
  CompileTarget,
  ControlPlaneConfig,
  DataResource,
  PortRange,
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

export interface ResolvedDataResource {
  id: string
  kind: DataResource['kind']
  path: string
}

export interface ResolvedBackupConfig {
  destination: string
  resources: readonly ResolvedDataResource[]
  intervalMinutes?: number
  retain: number
}

export interface ResolvedControlPlaneConfig {
  port: number
  stateDirectory: string
  access: {
    mode: AccessControlMode
  }
  backup?: ResolvedBackupConfig
}

export interface ResolvedCompileConfig {
  projectDirectory: string
  application: ResolvedApplicationConfig
  executable: ResolvedExecutableConfig
  runtime: ResolvedRuntimeConfig
  control?: ResolvedControlPlaneConfig
}

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3000
const DEFAULT_OUTPUT_DIRECTORY = 'dist/bin'
const DEFAULT_SPA_FALLBACK = 'index.html'
const DEFAULT_CONTROL_PORT = 3101
const DEFAULT_CONTROL_STATE_DIRECTORY = '.bun-single-compile'
const DEFAULT_BACKUP_RETENTION = 30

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
    control: config.control ? resolveControl(config.control) : undefined,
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
    control:
      config.control === undefined || config.control === false
        ? config.control
        : (readRecord(config.control, 'control') as unknown as ControlPlaneConfig),
  }
}

function resolveControl(input: ControlPlaneConfig): ResolvedControlPlaneConfig {
  const access = input.access === undefined ? {} : readRecord(input.access, 'control.access')

  return {
    port: readPort(input.port ?? DEFAULT_CONTROL_PORT, 'control.port'),
    stateDirectory: readNonEmptyString(
      input.stateDirectory ?? DEFAULT_CONTROL_STATE_DIRECTORY,
      'control.stateDirectory'
    ),
    access: {
      mode: readAccessControlMode(access.mode ?? 'off'),
    },
    backup: input.backup ? resolveBackup(input.backup) : undefined,
  }
}

function readAccessControlMode(value: unknown): AccessControlMode {
  if (value === 'off' || value === 'allow-by-default' || value === 'deny-by-default') {
    return value
  }
  throw new Error(
    'control.access.mode must be "off", "allow-by-default", or "deny-by-default".'
  )
}

function resolveBackup(input: BackupConfig): ResolvedBackupConfig {
  if (!Array.isArray(input.resources) || input.resources.length === 0) {
    throw new Error('control.backup.resources must contain at least one data resource.')
  }

  const resources = input.resources.map(resolveDataResource)
  const resourceIds = new Set<string>()
  for (const resource of resources) {
    if (resourceIds.has(resource.id)) {
      throw new Error(`control.backup.resources contains a duplicate id: ${resource.id}`)
    }
    resourceIds.add(resource.id)
  }

  return {
    destination: readNonEmptyString(input.destination, 'control.backup.destination'),
    resources,
    intervalMinutes:
      input.intervalMinutes === undefined
        ? undefined
        : readPositiveInteger(input.intervalMinutes, 'control.backup.intervalMinutes'),
    retain: readPositiveInteger(
      input.retain ?? DEFAULT_BACKUP_RETENTION,
      'control.backup.retain'
    ),
  }
}

function resolveDataResource(input: DataResource, index: number): ResolvedDataResource {
  const label = `control.backup.resources[${String(index)}]`
  const resource = readRecord(input, label)
  const kind = resource.kind
  if (kind !== 'sqlite' && kind !== 'directory' && kind !== 'file') {
    throw new Error(`${label}.kind must be "sqlite", "directory", or "file".`)
  }

  const id = readNonEmptyString(resource.id, `${label}.id`)
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error(`${label}.id must use lowercase letters, numbers, and single hyphens.`)
  }

  return {
    id,
    kind,
    path: readNonEmptyString(resource.path, `${label}.path`),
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

  const targets = input.targets ?? [getCurrentCompileTarget()]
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
    autoloadDotenv: readBoolean(input.autoloadDotenv ?? false, 'executable.autoloadDotenv'),
    autoloadBunfig: readBoolean(input.autoloadBunfig ?? false, 'executable.autoloadBunfig'),
    minify: readBoolean(input.minify ?? false, 'executable.minify'),
  }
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

function readPositiveInteger(value: unknown, label: string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  throw new Error(`${label} must be a positive whole number.`)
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

function getCurrentCompileTarget(): CompileTarget {
  const architecture = process.arch
  if (architecture !== 'arm64' && architecture !== 'x64') {
    throw new Error(`The current CPU architecture is not supported by Bun compile: ${architecture}`)
  }

  switch (process.platform) {
    case 'darwin':
      return `bun-darwin-${architecture}`
    case 'linux':
      return `bun-linux-${architecture}`
    case 'win32':
      return `bun-windows-${architecture}`
    default:
      throw new Error(`The current operating system is not supported by Bun compile: ${process.platform}`)
  }
}
