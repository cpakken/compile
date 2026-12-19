import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CompileTarget, ResolvedCompileConfig, WindowsExecutableConfig } from '../config'
import {
  getExecutableFileName,
  getHostCompileTarget,
  isHostCompileTarget,
  parseCompileTarget,
} from '../targets'
import { discoverAssets, toAssetRoute } from './discover-assets'
import { generateStagingFiles, generateWorkerStagingFiles } from './staging'
import { readWorkerManifest } from './worker-manifest'

export interface CompileProjectOptions {
  config: ResolvedCompileConfig
  aot?: boolean
  trim?: boolean
  debug?: boolean
  targets?: readonly string[]
  onProgress?: (message: string) => void
  onWarning?: (message: string) => void
}

export interface CompileResult {
  target: CompileTarget
  outputFile: string
  size: number
  assetCount: number
  aot: boolean
  trim: boolean
  warnings: readonly string[]
  diagnosticsFile?: string
}

// AOT warnings indicating a Worker or module target could not be resolved statically and will
// fail at runtime inside the compiled executable.
const FATAL_AOT_WARNING_CODES = new Set(['TS100082', 'TS100168', 'TS100169'])

export async function compileProject(options: CompileProjectOptions): Promise<CompileResult[]> {
  const { config } = options
  const aot = options.aot ?? config.executable.aot
  const trim = options.trim ?? config.executable.trim
  const targets = Array.from(
    new Set((options.targets ?? config.executable.targets).map(parseCompileTarget))
  )
  if (targets.length === 0) throw new Error('At least one compile target is required.')

  if (aot) assertHostTargets(targets)

  const outputFiles = targets.map((target) =>
    path.join(
      config.executable.outputDirectory,
      getExecutableFileName(config.executable.name, target, options.debug)
    )
  )
  assertUniqueOutputFiles(targets, outputFiles)

  await validateInputs(config, targets)
  // AOT keeps on-disk layout and follows each worker's literal new Worker(new URL(...)) directly;
  // JIT flattens chunks to the root, so workers are staged beside the entry from bun-workers.json.
  const workers =
    !aot && config.application.kind === 'fetch' && config.application.workers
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
    const { entryFile, embeddedDirectory } = await generateStagingFiles(
      stagingDirectory,
      config,
      assets,
      { debug: options.debug }
    )
    const workerEntryFiles = aot ? [] : await generateWorkerStagingFiles(stagingDirectory, workers)
    const entrypoints = [entryFile, ...workerEntryFiles]
    if (options.debug) {
      options.onProgress?.(`Application entry: ${entryFile}`)
      options.onProgress?.(`Embedded assets directory: ${embeddedDirectory}`)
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
      options.onProgress?.(
        `Compiling ${target} (${aot ? 'AOT' : 'JIT'}${trim ? '+trim' : ''}) to ${outputFile}`
      )

      const compileOptions: Bun.CompileBuildOptions = {
        target,
        outfile: outputFile,
        assets: [embeddedDirectory],
        autoloadDotenv: config.executable.autoloadDotenv,
        autoloadBunfig: config.executable.autoloadBunfig,
      }
      if (aot) compileOptions.aot = true
      if (trim) compileOptions.trim = true

      const targetWarnings: string[] = []
      if (target.startsWith('bun-windows-') && config.executable.windows) {
        compileOptions.windows = config.executable.windows
        if (process.platform !== 'win32' && hasWindowsPeMetadata(config.executable.windows)) {
          const message =
            'Windows PE metadata (icon, title, publisher, version, description, copyright) is only embedded when compiling on Windows.'
          targetWarnings.push(message)
          options.onWarning?.(message)
        }
      }

      const buildResult = await Bun.build({
        entrypoints,
        compile: compileOptions,
        minify: config.executable.minify,
        metafile: options.debug,
      })

      const { errors, warnings, fatalAotWarnings } = processBuildLogs(
        buildResult.logs,
        aot,
        options.onProgress,
        options.onWarning
      )
      targetWarnings.push(...warnings)

      if (!buildResult.success) {
        await rm(outputFile, { force: true })
        const details = errors.length > 0 ? `\n${errors.join('\n')}` : ''
        throw new Error(`Bun build failed for ${target}.${details}`)
      }
      if (fatalAotWarnings.length > 0) {
        await rm(outputFile, { force: true })
        throw new Error(
          `AOT build for ${target} failed due to unresolved worker/module warnings:\n${fatalAotWarnings.join('\n')}`
        )
      }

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
              aot,
              trim,
              outputFile,
              entrypoints,
              embeddedDirectory,
              workers: workerDiagnostics,
              logs: buildResult.logs.map((entry) => ({
                level: String(entry.level),
                message: entry.message,
                position: entry.position,
              })),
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
        assetCount: assets.length,
        aot,
        trim,
        warnings: targetWarnings,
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

function processBuildLogs(
  logs: readonly (BuildMessage | ResolveMessage)[],
  aot: boolean,
  onProgress?: (message: string) => void,
  onWarning?: (message: string) => void
): { errors: string[]; warnings: string[]; fatalAotWarnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const fatalAotWarnings: string[] = []

  for (const entry of logs) {
    const formatted = formatBuildLog(entry)
    // Bun's runtime BuildMessage emits level "warn" even though @types/bun types it as "warning".
    const level = String(entry.level)
    const code = /^(TS\d+):/.exec(entry.message)?.[1]

    if (level === 'error') {
      errors.push(formatted)
      onWarning?.(formatted)
      continue
    }

    if (level === 'warn' || level === 'warning') {
      warnings.push(formatted)
      onWarning?.(formatted)
      if (aot && code && FATAL_AOT_WARNING_CODES.has(code)) {
        fatalAotWarnings.push(formatted)
      }
      continue
    }

    onProgress?.(`[${level}] ${formatted}`)
  }

  return { errors, warnings, fatalAotWarnings }
}

function formatBuildLog(entry: BuildMessage | ResolveMessage): string {
  const location = entry.position
    ? `${entry.position.file}:${String(entry.position.line)}:${String(entry.position.column)}`
    : undefined
  return location ? `${entry.message} (${location})` : entry.message
}

function assertHostTargets(targets: readonly CompileTarget[]): void {
  const hostTarget = getHostCompileTarget()
  for (const target of targets) {
    if (!isHostCompileTarget(target, hostTarget)) {
      throw new Error(
        `AOT compilation only supports the host platform (${hostTarget}); cannot build ${target} with AOT. ` +
          'Build on that platform, or pass --no-aot (or set executable.aot: false).'
      )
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

async function validateInputs(
  config: ResolvedCompileConfig,
  targets: readonly CompileTarget[]
): Promise<void> {
  if (config.application.kind === 'fetch') {
    const entryStat = await stat(config.application.entry).catch(() => undefined)
    if (!entryStat?.isFile()) {
      throw new Error(`Fetch application entry does not exist: ${config.application.entry}`)
    }
  }

  const iconPath = config.executable.windows?.icon
  if (iconPath && targets.some((target) => target.startsWith('bun-windows-'))) {
    const iconStat = await stat(iconPath).catch(() => undefined)
    if (!iconStat?.isFile()) {
      throw new Error(`Windows icon file does not exist: ${iconPath}`)
    }
  }
}

function hasWindowsPeMetadata(windows: WindowsExecutableConfig): boolean {
  return Boolean(
    windows.icon ||
      windows.title ||
      windows.publisher ||
      windows.version ||
      windows.description ||
      windows.copyright
  )
}
