import type { ResolvedRuntimeConfig } from '../config'
import type { EmbeddedAsset } from './assets'
import {
  createApplicationHandler,
  loadRuntimeApplication,
  startPublicServer,
  type RuntimeApplication,
} from './core'
import { log } from './terminal'

export interface StartRuntimeOptions {
  application: RuntimeApplication
  assets: readonly EmbeddedAsset[]
  config: ResolvedRuntimeConfig
}

export async function startRuntime(options: StartRuntimeOptions): Promise<void> {
  try {
    const command = parseRuntimeCommand(process.argv.slice(2))
    if (command === 'help') {
      printRuntimeHelp()
      return
    }

    const loadedApplication = await loadRuntimeApplication(options.application)
    await loadedApplication.lifecycle?.migrate?.()
    await loadedApplication.lifecycle?.verifyData?.()
    const applicationHandler = createApplicationHandler(
      loadedApplication.handler,
      options.application,
      options.assets
    )

    await startPublicServer({
      config: options.config,
      fetch: (request) => applicationHandler(request),
    })
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

function parseRuntimeCommand(args: readonly string[]): 'serve' | 'help' {
  const normalized = args[0] === 'serve' ? args.slice(1) : args
  if (normalized.length === 0) return 'serve'
  if (normalized[0] === '--help' || normalized[0] === '-h' || normalized[0] === 'help') {
    return 'help'
  }
  throw new Error(`Unknown runtime command: ${normalized.join(' ')}`)
}

function printRuntimeHelp(): void {
  console.log(`Usage:
  executable                         Start the application`)
}
