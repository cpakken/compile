#!/usr/bin/env bun

import path from 'node:path'
import { Command } from 'commander'
import pc from 'picocolors'
import { compileProject } from './compiler'
import { loadCompileConfig } from './config'

interface CliOptions {
  config: string
  debug?: boolean
  target?: string[]
  verbose?: boolean
}

const program = new Command()
  .name('bun-single-compile')
  .description('Package a built fetch-handler application or SPA as a Bun executable.')
  .version('0.1.0')
  .option('-c, --config <path>', 'configuration file', 'compile.config.ts')
  .option('-t, --target <target...>', 'compile target; overrides configured targets')
  .option('--debug', 'create a separate diagnostic executable with runtime and build details')
  .option('--verbose', 'show individual compile destinations')
  .action(run)

await program.parseAsync(process.argv)

async function run(options: CliOptions): Promise<void> {
  try {
    const config = await loadCompileConfig(options.config)
    const results = await compileProject({
      config,
      debug: options.debug,
      targets: options.target,
      onProgress:
        options.verbose || options.debug ? (message) => console.log(pc.dim(message)) : undefined,
    })

    for (const result of results) {
      console.log(
        `${pc.green('Created')} ${path.relative(process.cwd(), result.outputFile)} ${pc.dim(
          `(${formatBytes(result.size)}, ${String(result.assetCount)} assets, ${result.target})`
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
