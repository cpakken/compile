import type { AccessControlMode } from '../control/contracts'

export type { AccessControlMode } from '../control/contracts'

export type CompileTarget = Bun.Build.CompileTarget

export interface AssetConfig {
  directory: string
  routePrefix?: string
  include?: readonly string[]
  exclude?: readonly string[]
  immutable?: boolean | 'hashed'
}

export interface FetchApplicationConfig {
  kind: 'fetch'
  entry: string
  assets?: string | AssetConfig
  workers?: string
}

export interface SpaApplicationConfig {
  kind: 'spa'
  assets: string | AssetConfig
  fallback?: string
}

export interface ExecutableConfig {
  name: string
  outputDirectory?: string
  targets?: readonly CompileTarget[]
  autoloadDotenv?: boolean
  autoloadBunfig?: boolean
  minify?: boolean
}

export interface PortRange {
  start: number
  end: number
}

export interface RuntimeConfig {
  name: string
  host?: string
  port?: number
  fallbackPorts?: PortRange
}

export interface AccessControlConfig {
  mode?: AccessControlMode
}

interface DataResourceConfig {
  id: string
  path: string
}

export interface SqliteDataResourceConfig extends DataResourceConfig {
  kind: 'sqlite'
}

export interface DirectoryDataResourceConfig extends DataResourceConfig {
  kind: 'directory'
}

export interface FileDataResourceConfig extends DataResourceConfig {
  kind: 'file'
}

export type DataResource =
  | SqliteDataResourceConfig
  | DirectoryDataResourceConfig
  | FileDataResourceConfig

export interface BackupConfig {
  destination: string
  resources: readonly DataResource[]
  intervalMinutes?: number
  retain?: number
}

export interface ControlPlaneConfig {
  port?: number
  stateDirectory?: string
  access?: AccessControlConfig
  backup?: BackupConfig
}

export interface BunSingleCompileConfig {
  application: FetchApplicationConfig | SpaApplicationConfig
  executable: ExecutableConfig
  runtime: RuntimeConfig
  control?: false | ControlPlaneConfig
}

export function defineConfig(config: BunSingleCompileConfig): BunSingleCompileConfig {
  return config
}
