import { mkdtemp, mkdir, rm, stat } from 'node:fs/promises'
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
  targets?: readonly string[]
  onProgress?: (message: string) => void
}

export interface CompileResult {
  target: CompileTarget
  outputFile: string
  size: number
  assetCount: number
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
      getExecutableFileName(config.executable.name, target)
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
  // Keep staging beside the target to avoid Windows drive boundaries. Generated imports also
  // canonicalize symlinks so macOS's /var -> /private/var alias cannot change their meaning.
  const stagingDirectory = await mkdtemp(
    path.join(config.projectDirectory, '.bun-single-compile-')
  )

  try {
    const controlAssets = config.control
      ? await buildControlUi(path.join(stagingDirectory, 'control-ui'))
      : []
    const { entryFile } = await generateStagingFiles(
      stagingDirectory,
      config,
      assets,
      controlAssets
    )
    const workerEntryFiles = await generateWorkerStagingFiles(stagingDirectory, workers)
    const results: CompileResult[] = []

    for (const [index, target] of targets.entries()) {
      const outputFile = outputFiles[index]
      if (!outputFile) throw new Error(`Missing output path for compile target: ${target}`)
      options.onProgress?.(`Compiling ${target} to ${outputFile}`)

      await Bun.build({
        entrypoints: [entryFile, ...workerEntryFiles],
        compile: {
          target,
          outfile: outputFile,
          autoloadDotenv: config.executable.autoloadDotenv,
          autoloadBunfig: config.executable.autoloadBunfig,
        },
        minify: config.executable.minify,
      })

      const outputStat = await stat(outputFile)
      results.push({
        target,
        outputFile,
        size: outputStat.size,
        assetCount: assets.length + controlAssets.length,
      })
    }

    return results
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true })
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
