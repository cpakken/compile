#!/usr/bin/env bun

import path from 'node:path'
import { Command } from 'commander'
import pc from 'picocolors'
import packageJson from '../package.json'
import { compileProject } from './compiler'
import { loadCompileConfig } from './config'

interface CliOptions {
  aot?: boolean
  config: string
  debug?: boolean
  target?: string[]
  trim?: boolean
  verbose?: boolean
}

const program = new Command()
  .name('bun-single-compile')
  .description('Package a built fetch-handler application or SPA as a Bun executable.')
  .version(packageJson.version)
  .option('-c, --config <path>', 'configuration file', 'compile.config.ts')
  .option('-t, --target <target...>', 'compile target; overrides configured targets')
  .option('--aot', 'compile JavaScript/TypeScript ahead of time (host platform only)')
  .option('--no-aot', 'use a bundled JIT executable instead of AOT')
  .option('--trim', 'remove unused Bun and Node.js APIs from the executable')
  .option('--no-trim', 'disable executable trimming')
  .option('--debug', 'create a separate diagnostic executable with runtime and build details')
  .option('--verbose', 'show individual compile destinations')
  .action(run)

await program.parseAsync(process.argv)

async function run(options: CliOptions): Promise<void> {
  try {
    const config = await loadCompileConfig(options.config)
    const results = await compileProject({
      config,
      aot: options.aot,
      trim: options.trim,
      debug: options.debug,
      targets: options.target,
      onProgress:
        options.verbose || options.debug ? (message) => console.log(pc.dim(message)) : undefined,
      onWarning: (message) => console.warn(`${pc.yellow('[WARNING]')} ${message}`),
    })

    for (const result of results) {
      const mode = `${result.aot ? 'AOT' : 'JIT'}${result.trim ? '+trim' : ''}`
      console.log(
        `${pc.green('Created')} ${path.relative(process.cwd(), result.outputFile)} ${pc.dim(
          `(${formatBytes(result.size)}, ${String(result.assetCount)} assets, ${result.target}, ${mode})`
        )}`
      )
      if (result.diagnosticsFile) {
        console.log(`${pc.cyan('Debug')} ${path.relative(process.cwd(), result.diagnosticsFile)}`)
      }
    }
  } catch (error) {
    printError(error)
    process.exitCode = 1
  }
}

function printError(error: unknown): void {
  console.error(`${pc.red('[ERROR]')} ${error instanceof Error ? error.message : String(error)}`)

  if (error instanceof AggregateError) {
    for (const detail of error.errors) {
      console.error(detail)
    }
  }
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`
}
