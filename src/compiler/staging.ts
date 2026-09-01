import { realpathSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedCompileConfig } from '../config'
import { toAssetRoute } from './asset-routes'
import type { DiscoveredAsset } from './discover-assets'
import type { WorkerEntrypoint } from './worker-manifest'

export interface StagingFiles {
  entryFile: string
  assetsFile: string
  controlAssetsFile?: string
}

export interface GenerateStagingFilesOptions {
  debug?: boolean
}

const RUNTIME_START_FILE = path.resolve(import.meta.dir, '../runtime/start.ts')
const CONTROLLED_RUNTIME_START_FILE = path.resolve(
  import.meta.dir,
  '../runtime/start-with-control.ts'
)

export async function generateStagingFiles(
  stagingDirectory: string,
  config: ResolvedCompileConfig,
  assets: readonly DiscoveredAsset[],
  controlAssets: readonly DiscoveredAsset[] = [],
  options: GenerateStagingFilesOptions = {}
): Promise<StagingFiles> {
  await mkdir(stagingDirectory, { recursive: true })

  const assetsFile = path.join(stagingDirectory, 'embedded-assets.gen.ts')
  const entryFile = path.join(stagingDirectory, 'entry.gen.ts')

  await writeFile(assetsFile, renderAssetsModule(stagingDirectory, assets))
  const controlAssetsFile = config.control
    ? path.join(stagingDirectory, 'embedded-control-assets.gen.ts')
    : undefined
  if (controlAssetsFile) {
    await writeFile(controlAssetsFile, renderAssetsModule(stagingDirectory, controlAssets))
  }
  await writeFile(entryFile, renderEntryModule(stagingDirectory, config, options.debug))

  return { entryFile, assetsFile, controlAssetsFile }
}

/**
 * Materializes each built worker at the root-level name used by its runtime specifier.
 * Bun collapses import-only entry wrappers into their nested modules, which leaves no
 * matching standalone-graph entry and makes the worker loader fall back to disk.
 */
export async function generateWorkerStagingFiles(
  stagingDirectory: string,
  workers: readonly WorkerEntrypoint[]
): Promise<string[]> {
  const reservedFileNames = new Set([
    'entry.gen.ts',
    'embedded-assets.gen.ts',
    'embedded-control-assets.gen.ts',
  ])
  const entryFiles: string[] = []

  for (const worker of workers) {
    const fileName = path.basename(worker.entry)
    if (reservedFileNames.has(fileName)) {
      throw new Error(`Worker entry file names must be unique: ${fileName}`)
    }
    reservedFileNames.add(fileName)

    const entryFile = path.join(stagingDirectory, fileName)
    await copyFile(worker.entry, entryFile)
    entryFiles.push(entryFile)
  }

  return entryFiles
}

function renderAssetsModule(
  stagingDirectory: string,
  assets: readonly DiscoveredAsset[]
): string {
  const imports = assets
    .map(
      (asset, index) =>
        `import asset${String(index)} from ${quote(toImportSpecifier(stagingDirectory, asset.absolutePath))} with { type: 'file' }`
    )
    .join('\n')

  const entries = assets
    .map(
      (asset, index) => `  {
    route: ${quote(asset.route)},
    path: asset${String(index)} as unknown as string,
    contentType: ${quote(asset.contentType)},
    size: ${String(asset.size)},
    hash: ${quote(asset.hash)},
    immutable: ${String(asset.immutable)},
  }`
    )
    .join(',\n')

  return `${generatedHeader()}${imports ? `${imports}\n\n` : ''}export const embeddedAssets = [${entries ? `\n${entries},\n` : ''}] as const
`
}

function renderEntryModule(
  stagingDirectory: string,
  config: ResolvedCompileConfig,
  debug = false
): string {
  const runtimeStartFile = config.control
    ? CONTROLLED_RUNTIME_START_FILE
    : RUNTIME_START_FILE
  const runtimeImport = quote(toImportSpecifier(stagingDirectory, runtimeStartFile))
  const runtimeConfig = JSON.stringify(config.runtime)
  const controlImport = config.control
    ? "import { embeddedAssets as embeddedControlAssets } from './embedded-control-assets.gen.ts'\n"
    : ''
  const controlOptions = config.control
    ? `  controlAssets: embeddedControlAssets,\n  control: ${JSON.stringify(config.control)},\n`
    : ''
  const application = config.application
  const debugPrelude = debug
    ? `process.env.BUN_SINGLE_COMPILE_DEBUG = '1'
console.error('[bun-single-compile debug]', JSON.stringify({
  bunVersion: Bun.version,
  bunRevision: Bun.revision,
  platform: process.platform,
  architecture: process.arch,
  executable: process.execPath,
  bunMain: Bun.main,
  cwd: process.cwd(),
  importMetaUrl: import.meta.url,
  importMetaDir: import.meta.dir,
}, null, 2))

`
    : ''

  if (application.kind === 'fetch') {
    const applicationImport = quote(toImportSpecifier(stagingDirectory, application.entry))
    return `${generatedHeader()}import { startRuntime } from ${runtimeImport}
import { embeddedAssets } from './embedded-assets.gen.ts'
${controlImport}

${debugPrelude}await startRuntime({
  application: { kind: 'fetch', load: () => import(${applicationImport}) },
  assets: embeddedAssets,
  config: ${runtimeConfig},
${controlOptions}})
`
  }

  const fallbackRoute = toAssetRoute(application.assets.routePrefix, application.fallback)
  return `${generatedHeader()}import { startRuntime } from ${runtimeImport}
import { embeddedAssets } from './embedded-assets.gen.ts'
${controlImport}

${debugPrelude}await startRuntime({
  application: { kind: 'spa', fallbackRoute: ${quote(fallbackRoute)} },
  assets: embeddedAssets,
  config: ${runtimeConfig},
${controlOptions}})
`
}

function toImportSpecifier(fromDirectory: string, targetPath: string): string {
  const canonicalFromDirectory = realpathSync(fromDirectory)
  const canonicalTargetPath = realpathSync(targetPath)
  const relativePath = path.relative(canonicalFromDirectory, canonicalTargetPath)
  if (path.isAbsolute(relativePath)) return toPosixPath(canonicalTargetPath)

  const specifier = toPosixPath(relativePath)
  return specifier.startsWith('.') ? specifier : `./${specifier}`
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join(path.posix.sep)
}

function generatedHeader(): string {
  return `// Generated temporarily by bun-single-compile. Do not edit.
// @ts-nocheck
/* oxlint-disable */

`
}

function quote(value: string): string {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')
}
