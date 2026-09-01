import type { ResolvedRuntimeConfig } from '../config'
import type { EmbeddedAsset } from './assets'
import {
  createApplicationHandler,
  loadRuntimeApplication,
  startPublicServer,
  type RuntimeApplication,
} from './core'
import type { RuntimeLifecycle } from './contracts'
import { prepareRuntimeLifecycle } from './lifecycle'
import { log, waitForFatalErrorAcknowledgement } from './terminal'

export interface StartRuntimeOptions {
  application: RuntimeApplication
  assets: readonly EmbeddedAsset[]
  config: ResolvedRuntimeConfig
}

export async function startRuntime(options: StartRuntimeOptions): Promise<void> {
  let lifecycle: RuntimeLifecycle | undefined
  try {
    const command = parseRuntimeCommand(process.argv.slice(2))
    if (command === 'help') {
      printRuntimeHelp()
      return
    }

    const loadedApplication = await loadRuntimeApplication(options.application)
    lifecycle = loadedApplication.lifecycle
    const preparation = await prepareRuntimeLifecycle({
      applicationName: options.config.name,
      lifecycle,
      reason: 'serve',
    })
    if (preparation === 'cancelled') {
      await lifecycle?.close?.()
      return
    }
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
    try {
      await lifecycle?.close?.()
    } catch (closeError) {
      log.error(`Application cleanup failed: ${formatError(closeError)}`)
    }
    log.error(`Application startup failed: ${formatError(error)}`)
    process.exitCode = 1
    await waitForFatalErrorAcknowledgement()
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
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
