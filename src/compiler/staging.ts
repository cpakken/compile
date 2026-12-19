import { realpathSync } from 'node:fs'
import { constants, copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedCompileConfig } from '../config'
import { type DiscoveredAsset, toAssetRoute } from './discover-assets'
import type { WorkerEntrypoint } from './worker-manifest'

export interface StagingFiles {
  entryFile: string
  embeddedDirectory: string
}

export interface GenerateStagingFilesOptions {
  debug?: boolean
}

const RUNTIME_START_FILE = path.resolve(import.meta.dir, '../runtime/start.ts')

export async function generateStagingFiles(
  stagingDirectory: string,
  config: ResolvedCompileConfig,
  assets: readonly DiscoveredAsset[],
  options: GenerateStagingFilesOptions = {}
): Promise<StagingFiles> {
  await mkdir(stagingDirectory, { recursive: true })

  // Stage assets as a data directory beside the entry so JIT (flat root) and AOT (on-disk layout)
  // both find them at path.join(import.meta.dir, 'embedded') without naming asset files in code.
  const embeddedDirectory = path.join(stagingDirectory, 'embedded')
  const filesDirectory = path.join(embeddedDirectory, 'files')
  const entryFile = path.join(stagingDirectory, 'entry.gen.ts')

  const directories = new Set<string>([embeddedDirectory])
  for (const asset of assets) {
    directories.add(path.dirname(path.join(filesDirectory, ...asset.relativePath.split('/'))))
  }
  await Promise.all([...directories].map((directory) => mkdir(directory, { recursive: true })))

  await Promise.all([
    ...assets.map((asset) =>
      copyFile(
        asset.absolutePath,
        path.join(filesDirectory, ...asset.relativePath.split('/')),
        constants.COPYFILE_FICLONE
      )
    ),
    writeFile(
      path.join(embeddedDirectory, 'manifest.json'),
      JSON.stringify(
        assets.map(({ route, relativePath, contentType, size, hash, immutable }) => ({
          route,
          file: relativePath,
          contentType,
          size,
          hash,
          immutable,
        }))
      )
    ),
    writeFile(entryFile, renderEntryModule(stagingDirectory, config, options.debug)),
  ])

  return { entryFile, embeddedDirectory }
}

// Bun's JIT bundler collapses import-only entry wrappers into nested modules, so each worker
// must be copied verbatim to its root-level filename to stay in the standalone module graph.
export async function generateWorkerStagingFiles(
  stagingDirectory: string,
  workers: readonly WorkerEntrypoint[]
): Promise<string[]> {
  const reservedFileNames = new Set(['entry.gen.ts', 'embedded'])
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

function renderEntryModule(
  stagingDirectory: string,
  config: ResolvedCompileConfig,
  debug = false
): string {
  const runtimeImport = quote(toImportSpecifier(stagingDirectory, RUNTIME_START_FILE))
  const runtimeConfig = JSON.stringify(config.runtime)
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
    return `${generatedHeader()}import path from 'node:path'
import { startRuntime } from ${runtimeImport}

${debugPrelude}await startRuntime({
  application: { kind: 'fetch', load: () => import(${applicationImport}) },
  assetsDirectory: path.join(import.meta.dir, 'embedded'),
  config: ${runtimeConfig},
})
`
  }

  const fallbackRoute = toAssetRoute(application.assets.routePrefix, application.fallback)
  return `${generatedHeader()}import path from 'node:path'
import { startRuntime } from ${runtimeImport}

${debugPrelude}await startRuntime({
  application: { kind: 'spa', fallbackRoute: ${quote(fallbackRoute)} },
  assetsDirectory: path.join(import.meta.dir, 'embedded'),
  config: ${runtimeConfig},
})
`
}

function toImportSpecifier(fromDirectory: string, targetPath: string): string {
  const canonicalFromDirectory = realpathSync(fromDirectory)
  const canonicalTargetPath = realpathSync(targetPath)
  const relativePath = path.relative(canonicalFromDirectory, canonicalTargetPath)
  if (path.isAbsolute(relativePath)) return canonicalTargetPath.replaceAll('\\', '/')

  const specifier = relativePath.replaceAll('\\', '/')
  return specifier.startsWith('.') ? specifier : `./${specifier}`
}

function generatedHeader(): string {
  return `// Generated temporarily by bun-single-compile. Do not edit.
// @ts-nocheck

`
}

function quote(value: string): string {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')
}
