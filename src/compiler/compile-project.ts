import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CompileTarget, ResolvedCompileConfig } from '../config'
import { toAssetRoute } from './asset-routes'
import { buildControlUi } from './control-ui'
import { discoverAssets } from './discover-assets'
import { generateStagingFiles, generateWorkerStagingFiles } from './staging'
import { getExecutableFileName, parseCompileTarget } from './targets'
import { readWorkerManifest } from './worker-manifest'

export interface CompileProjectOptions {
  config: ResolvedCompileConfig
  debug?: boolean
  targets?: readonly string[]
  onProgress?: (message: string) => void
}

export interface CompileResult {
  target: CompileTarget
  outputFile: string
  size: number
  assetCount: number
  diagnosticsFile?: string
}

export async function compileProject(options: CompileProjectOptions): Promise<CompileResult[]> {
  const { config } = options
  const targets = Array.from(
    new Set((options.targets ?? config.executable.targets).map(parseCompileTarget))
  )
  if (targets.length === 0) throw new Error('At least one compile target is required.')

  const outputFiles = targets.map((target) =>
    path.join(
      config.executable.outputDirectory,
      getExecutableFileName(config.executable.name, target, options.debug)
    )
  )
  assertUniqueOutputFiles(targets, outputFiles)

  await validateApplicationOutput(config)
  const workers =
    config.application.kind === 'fetch' && config.application.workers
      ? await readWorkerManifest(config.application.workers)
      : []
  const assets = config.application.assets
    ? await discoverAssets(config.application.assets)
    : []

  if (config.application.kind === 'spa') {
    const fallbackRoute = toAssetRoute(
      config.application.assets.routePrefix,
      config.application.fallback
    )
    if (!assets.some((asset) => asset.route === fallbackRoute)) {
      throw new Error(
        `SPA fallback was not found in the embedded assets: ${config.application.fallback}`
      )
    }
  }

  await mkdir(config.executable.outputDirectory, { recursive: true })
  // Keep staging inside the project to avoid Windows drive boundaries. Debug staging lives beside
  // the output so retained generated sources do not interfere with source-oriented project tools.
  const stagingDirectory = await mkdtemp(
    path.join(
      options.debug ? config.executable.outputDirectory : config.projectDirectory,
      options.debug ? '.bun-single-compile-debug-' : '.bun-single-compile-'
    )
  )
  if (options.debug) {
    options.onProgress?.(`Bun ${Bun.version} (${Bun.revision}) on ${process.platform}-${process.arch}`)
    options.onProgress?.(`Staging build inputs in ${stagingDirectory}`)
  }

  try {
    const controlAssets = config.control
      ? await buildControlUi(path.join(stagingDirectory, 'control-ui'))
      : []
    const { entryFile } = await generateStagingFiles(
      stagingDirectory,
      config,
      assets,
      controlAssets,
      { debug: options.debug }
    )
    const workerEntryFiles = await generateWorkerStagingFiles(stagingDirectory, workers)
    const entrypoints = [entryFile, ...workerEntryFiles]
    if (options.debug) {
      options.onProgress?.(`Application entry: ${entryFile}`)
      for (const [index, worker] of workers.entries()) {
        const stagedEntry = workerEntryFiles[index]
        if (stagedEntry) {
          options.onProgress?.(`Worker ${worker.name}: ${worker.entry} -> ${stagedEntry}`)
        }
      }
    }
    const workerDiagnostics = options.debug
      ? await Promise.all(
          workers.map(async (worker, workerIndex) => {
            const stagedEntry = workerEntryFiles[workerIndex]
            if (!stagedEntry) throw new Error(`Missing staged entry for worker: ${worker.name}`)

            const source = await readFile(stagedEntry)
            return {
              name: worker.name,
              sourceFile: worker.entry,
              stagedEntry,
              size: source.byteLength,
              sha256: createHash('sha256').update(source).digest('hex'),
            }
          })
        )
      : undefined
    const results: CompileResult[] = []

    for (const [index, target] of targets.entries()) {
      const outputFile = outputFiles[index]
      if (!outputFile) throw new Error(`Missing output path for compile target: ${target}`)
      options.onProgress?.(`Compiling ${target} to ${outputFile}`)

      const buildResult = await Bun.build({
        entrypoints,
        compile: {
          target,
          outfile: outputFile,
          autoloadDotenv: config.executable.autoloadDotenv,
          autoloadBunfig: config.executable.autoloadBunfig,
        },
        minify: config.executable.minify,
        metafile: options.debug,
      })

      const outputStat = await stat(outputFile)
      const diagnosticsFile = options.debug
        ? path.join(stagingDirectory, `${target}.diagnostics.json`)
        : undefined
      if (diagnosticsFile) {
        await writeFile(
          diagnosticsFile,
          `${JSON.stringify(
            {
              version: 1,
              compiler: {
                bunVersion: Bun.version,
                bunRevision: Bun.revision,
                hostPlatform: process.platform,
                hostArchitecture: process.arch,
              },
              target,
              outputFile,
              entrypoints,
              workers: workerDiagnostics,
              metafile: buildResult.metafile,
            },
            null,
            2
          )}\n`
        )
        options.onProgress?.(`Wrote build diagnostics to ${diagnosticsFile}`)
      }
      results.push({
        target,
        outputFile,
        size: outputStat.size,
        assetCount: assets.length + controlAssets.length,
        diagnosticsFile,
      })
    }

    return results
  } finally {
    if (options.debug) {
      options.onProgress?.(`Retained staging files in ${stagingDirectory}`)
    } else {
      await rm(stagingDirectory, { recursive: true, force: true })
    }
  }
}

function assertUniqueOutputFiles(
  targets: readonly CompileTarget[],
  outputFiles: readonly string[]
): void {
  const targetByOutput = new Map<string, CompileTarget>()

  for (const [index, outputFile] of outputFiles.entries()) {
    const target = targets[index]
    if (!target) continue

    const conflictingTarget = targetByOutput.get(outputFile)
    if (conflictingTarget) {
      throw new Error(
        `Compile targets ${conflictingTarget} and ${target} resolve to the same output file: ` +
          `${outputFile}. Run them separately with --target.`
      )
    }

    targetByOutput.set(outputFile, target)
  }
}

async function validateApplicationOutput(config: ResolvedCompileConfig): Promise<void> {
  if (config.application.kind !== 'fetch') return

  const entryStat = await stat(config.application.entry).catch(() => undefined)
  if (!entryStat?.isFile()) {
    throw new Error(`Fetch application entry does not exist: ${config.application.entry}`)
  }
}
