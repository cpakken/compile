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

export interface WindowsExecutableConfig {
  hideConsole?: boolean
  icon?: string
  title?: string
  publisher?: string
  version?: string
  description?: string
  copyright?: string
}

export interface ExecutableConfig {
  name: string
  outputDirectory?: string
  targets?: readonly CompileTarget[]
  aot?: boolean
  trim?: boolean
  windows?: WindowsExecutableConfig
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

export interface BunSingleCompileConfig {
  application: FetchApplicationConfig | SpaApplicationConfig
  executable: ExecutableConfig
  runtime: RuntimeConfig
}

export function defineConfig(config: BunSingleCompileConfig): BunSingleCompileConfig {
  return config
}
