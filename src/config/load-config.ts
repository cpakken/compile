import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveCompileConfig, type ResolvedCompileConfig } from './resolve-config'

export async function loadCompileConfig(configPath: string): Promise<ResolvedCompileConfig> {
  const absoluteConfigPath = path.resolve(configPath)
  if (!(await Bun.file(absoluteConfigPath).exists())) {
    throw new Error(`Compile configuration was not found: ${absoluteConfigPath}`)
  }

  const configUrl = pathToFileURL(absoluteConfigPath)
  configUrl.searchParams.set('loaded', String(Date.now()))

  const configModule: unknown = await import(configUrl.href)
  if (!isRecord(configModule) || !('default' in configModule)) {
    throw new Error(`Compile configuration must have a default export: ${absoluteConfigPath}`)
  }

  return resolveCompileConfig(configModule.default, path.dirname(absoluteConfigPath))
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}
