import type { ResolvedRuntimeConfig } from '../config'
import { createAssetResponse, type EmbeddedAsset, loadEmbeddedAssets } from './assets'
import type { RuntimeLifecycle } from './contracts'
import { prepareRuntimeLifecycle, readRuntimeLifecycle } from './lifecycle'
import { normalizeClientAddress, withClientAddress } from './request-metadata'
import { parseHost, parsePort, resolveServerPort } from './startup-config'
import { formatError, log, printStartupDetails, waitForFatalErrorAcknowledgement } from './terminal'

export type FetchHandler = (request: Request) => Response | Promise<Response>

export type RuntimeApplication =
  | {
      kind: 'fetch'
      load: () => Promise<unknown>
    }
  | {
      kind: 'spa'
      fallbackRoute: string
    }

export interface StartRuntimeOptions {
  application: RuntimeApplication
  assetsDirectory: string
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
    })
    if (preparation === 'cancelled') {
      await lifecycle?.close?.()
      return
    }

    const applicationHandler = createApplicationHandler(
      loadedApplication.handler,
      options.application,
      loadEmbeddedAssets(options.assetsDirectory)
    )

    await startPublicServer(options.config, applicationHandler)
  } catch (error) {
    try {
      await lifecycle?.close?.()
    } catch (closeError) {
      log.error(`Application cleanup failed: ${formatError(closeError, { stack: true })}`)
    }
    log.error(`Application startup failed: ${formatError(error, { stack: true })}`)
    process.exitCode = 1
    await waitForFatalErrorAcknowledgement()
  }
}

async function startPublicServer(
  config: ResolvedRuntimeConfig,
  handler: FetchHandler
): Promise<Bun.Server<undefined>> {
  const requestedPort = parsePort(process.env.PORT, config.port)
  const hostname = parseHost(process.env.HOST, config.host)
  const port = await resolveServerPort(requestedPort, hostname, config.fallbackPorts)
  const server = Bun.serve({
    hostname,
    port,
    fetch(request, activeServer) {
      const clientAddress = normalizeClientAddress(activeServer.requestIP(request)?.address)
      return handler(withClientAddress(request, clientAddress))
    },
    error(error) {
      log.error(`Request error: ${error.message}`)
      return new Response('Internal Server Error', { status: 500 })
    },
  })

  const actualPort = server.port ?? port
  if (actualPort !== requestedPort) {
    log.warning(
      `Port ${String(requestedPort)} is unavailable on ${hostname}; using ${String(actualPort)} instead`
    )
  }

  printStartupDetails(config.name, actualPort, hostname)
  return server
}

async function loadRuntimeApplication(application: RuntimeApplication): Promise<{
  handler?: unknown
  lifecycle?: RuntimeLifecycle
}> {
  if (application.kind === 'spa') return {}
  const loaded: unknown = await application.load()
  if (!isRecord(loaded) || !('default' in loaded)) {
    throw new Error('Fetch application entry must have a default export.')
  }
  const lifecycle =
    'runtimeLifecycle' in loaded ? readRuntimeLifecycle(loaded.runtimeLifecycle) : undefined
  return { handler: loaded.default, lifecycle }
}

function createApplicationHandler(
  handler: unknown,
  application: RuntimeApplication,
  assets: readonly EmbeddedAsset[]
): FetchHandler {
  const assetByRoute = new Map(assets.map((asset) => [asset.route, asset]))
  const fallback = createFallbackHandler(handler, application, assets)

  return (request) => {
    const asset = assetByRoute.get(new URL(request.url).pathname)
    return asset ? createAssetResponse(asset, request) : fallback(request)
  }
}

function createFallbackHandler(
  handler: unknown,
  application: RuntimeApplication,
  assets: readonly EmbeddedAsset[]
): FetchHandler {
  if (application.kind === 'fetch') return normalizeFetchHandler(handler)

  const fallbackAsset = assets.find((asset) => asset.route === application.fallbackRoute)
  if (!fallbackAsset) {
    throw new Error(`SPA fallback asset is missing: ${application.fallbackRoute}`)
  }
  return (request) => createAssetResponse(fallbackAsset, request)
}

function normalizeFetchHandler(value: unknown): FetchHandler {
  if (typeof value === 'function') return value as FetchHandler
  if (isRecord(value) && typeof value.fetch === 'function') {
    const fetch = value.fetch as FetchHandler
    return (request) => fetch.call(value, request)
  }
  throw new Error(
    'Fetch application entry must default-export a function or an object with fetch().'
  )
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

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}
