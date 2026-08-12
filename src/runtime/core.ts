import type { ResolvedRuntimeConfig } from '../config'
import { createAssetResponse, type EmbeddedAsset } from './assets'
import { getLocalUrls, getNetworkUrls } from './network'
import { parseHost, parsePort, resolveServerPort } from './startup-config'
import { log, printStartupDetails } from './terminal'

export interface FetchHandlerObject {
  fetch(request: Request): Response | Promise<Response>
}

export type FetchHandler = (request: Request) => Response | Promise<Response>

export interface RuntimeLifecycle {
  migrate?(): void | Promise<void>
  verifyData?(): void | Promise<void>
  close?(): void | Promise<void>
}

export type RuntimeApplication =
  | {
      kind: 'fetch'
      load: () => Promise<unknown>
    }
  | {
      kind: 'spa'
      fallbackRoute: string
    }

export interface StartPublicServerOptions {
  config: ResolvedRuntimeConfig
  fetch(request: Request, server: Bun.Server<undefined>): Response | Promise<Response>
}

export async function startPublicServer(
  options: StartPublicServerOptions
): Promise<{ server: Bun.Server<undefined>; publicUrl: string }> {
  const requestedPort = parsePort(process.env.PORT, options.config.port)
  const hostname = parseHost(process.env.HOST, options.config.host)
  const port = await resolveServerPort(requestedPort, hostname, options.config.fallbackPorts)
  const server = Bun.serve({
    hostname,
    port,
    fetch: options.fetch,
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
  return {
    server,
    publicUrl: getNetworkUrls(actualPort, hostname)[0] ?? getLocalUrls(actualPort, hostname)[0] ?? '',
  }
}

export async function loadRuntimeApplication(application: RuntimeApplication): Promise<{
  handler?: unknown
  lifecycle?: RuntimeLifecycle
}> {
  if (application.kind === 'spa') return {}
  const loaded: unknown = await application.load()
  if (!isRecord(loaded) || !('default' in loaded)) {
    throw new Error('Fetch application entry must have a default export.')
  }
  const lifecycle = 'runtimeLifecycle' in loaded ? readLifecycle(loaded.runtimeLifecycle) : undefined
  return { handler: loaded.default, lifecycle }
}

export function createApplicationHandler(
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

function readLifecycle(value: unknown): RuntimeLifecycle | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new Error('runtimeLifecycle must be an object.')
  if (value.migrate !== undefined && typeof value.migrate !== 'function') {
    throw new Error('runtimeLifecycle.migrate must be a function.')
  }
  if (value.verifyData !== undefined && typeof value.verifyData !== 'function') {
    throw new Error('runtimeLifecycle.verifyData must be a function.')
  }
  if (value.close !== undefined && typeof value.close !== 'function') {
    throw new Error('runtimeLifecycle.close must be a function.')
  }
  return value as RuntimeLifecycle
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
    const fetch = value.fetch as FetchHandlerObject['fetch']
    return (request) => fetch.call(value, request)
  }
  throw new Error(
    'Fetch application entry must default-export a function or an object with fetch().'
  )
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}
