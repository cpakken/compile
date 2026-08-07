import type { ResolvedRuntimeConfig } from '../config'
import {
  createAssetResponse,
  createAssetRoutes,
  type EmbeddedAsset,
} from './assets'
import { parseHost, parsePort, resolveServerPort } from './startup-config'
import { log, printStartupDetails } from './terminal'

export interface FetchHandlerObject {
  fetch(request: Request): Response | Promise<Response>
}

export type FetchHandler = (request: Request) => Response | Promise<Response>

export type RuntimeApplication =
  | {
      kind: 'fetch'
      handler: unknown
    }
  | {
      kind: 'spa'
      fallbackRoute: string
    }

export interface StartRuntimeOptions {
  application: RuntimeApplication
  assets: readonly EmbeddedAsset[]
  config: ResolvedRuntimeConfig
}

export async function startRuntime(options: StartRuntimeOptions): Promise<void> {
  try {
    const requestedPort = parsePort(process.env.PORT, options.config.port)
    const hostname = parseHost(process.env.HOST, options.config.host)
    const port = await resolveServerPort(requestedPort, hostname, options.config.fallbackPorts)
    const assetRoutes = createAssetRoutes(options.assets)
    const fallback = createFallbackHandler(options.application, options.assets)

    const server = Bun.serve({
      hostname,
      port,
      routes: {
        ...assetRoutes,
        '/*': fallback,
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

    printStartupDetails(options.config.name, actualPort, hostname)
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

function createFallbackHandler(
  application: RuntimeApplication,
  assets: readonly EmbeddedAsset[]
): FetchHandler {
  if (application.kind === 'fetch') return normalizeFetchHandler(application.handler)

  const fallbackAsset = assets.find((asset) => asset.route === application.fallbackRoute)
  if (!fallbackAsset) {
    throw new Error(`SPA fallback asset is missing: ${application.fallbackRoute}`)
  }

  return (request) => createAssetResponse(fallbackAsset, request)
}

function normalizeFetchHandler(value: unknown): FetchHandler {
  if (typeof value === 'function') {
    return value as (request: Request) => Response | Promise<Response>
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    'fetch' in value &&
    typeof value.fetch === 'function'
  ) {
    const fetch = value.fetch as FetchHandlerObject['fetch']
    return (request) => fetch.call(value, request)
  }

  throw new Error(
    'Fetch application entry must default-export a function or an object with fetch().'
  )
}
