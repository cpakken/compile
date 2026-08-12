import { timingSafeEqual } from 'node:crypto'
import type { BackupService } from '../backup'
import type { ResolvedControlPlaneConfig } from '../config'
import type { ResourceMonitor } from '../monitoring'
import { createAssetResponse, type EmbeddedAsset } from '../runtime/assets'
import type {
  AccessResponse,
  ApiErrorResponse,
  BackupsResponse,
  ControlServerEvent,
  LiveTicketResponse,
  ResourcesResponse,
  RuntimeStatusResponse,
} from './contracts'
import type { ControlEventHub } from './events'
import { LiveTicketStore } from './live-tickets'
import type { ControlState } from './state'

const LIVE_PATH = '/api/live'
const LIVE_TOPIC = 'control-live'

interface ControlSocketData {
  connectedAt: number
}

export interface ControlServerContext {
  applicationName: string
  publicUrl: () => string
  config: ResolvedControlPlaneConfig
  assets: readonly EmbeddedAsset[]
  state: ControlState
  backup?: BackupService
  resources: ResourceMonitor
  events: ControlEventHub
  allowedOrigins: readonly string[]
  adminToken: string
}

export interface ControlServerHandle {
  server: Bun.Server<ControlSocketData>
  stop(): Promise<void>
}

export function startControlServer(context: ControlServerContext): ControlServerHandle {
  const assetByRoute = new Map(context.assets.map((asset) => [asset.route, asset]))
  const fallback = context.assets.find((asset) => asset.route === '/index.html')
  if (!fallback) throw new Error('Control UI is missing its index.html asset.')
  const tickets = new LiveTicketStore()

  const server = Bun.serve<ControlSocketData>({
    hostname: '127.0.0.1',
    port: context.config.port,
    async fetch(request, bunServer) {
      try {
        if (!isAllowedControlHost(request, context.config.port)) {
          return new Response('Invalid Host', { status: 421 })
        }

        const url = new URL(request.url)
        if (request.method === 'GET' && url.pathname === LIVE_PATH) {
          return upgradeLiveConnection(request, url, bunServer, context, tickets)
        }
        if (url.pathname.startsWith('/api/')) {
          return await handleApiRequest(request, url, context, tickets)
        }

        const asset = assetByRoute.get(url.pathname) ?? fallback
        return withSecurityHeaders(createAssetResponse(asset, request), context.config.port)
      } catch (error) {
        return jsonError(error, 500)
      }
    },
    websocket: {
      open(socket) {
        socket.subscribe(LIVE_TOPIC)
        socket.send(
          serializeEvent({
            type: 'connected',
            serverTime: Date.now(),
          })
        )
      },
      message(socket) {
        socket.close(1003, 'This connection only publishes server events.')
      },
      close(socket) {
        socket.unsubscribe(LIVE_TOPIC)
      },
    },
    error(error) {
      return jsonError(error, 500)
    },
  })

  const unsubscribe = context.events.subscribe((event) => {
    server.publish(LIVE_TOPIC, serializeEvent(event))
  })

  return {
    server,
    async stop() {
      unsubscribe()
      await server.stop()
    },
  }
}

async function handleApiRequest(
  request: Request,
  url: URL,
  context: ControlServerContext,
  tickets: LiveTicketStore
): Promise<Response> {
  if (!hasValidAdminToken(request, context.adminToken)) {
    return jsonResponse<ApiErrorResponse>({ error: 'Administrator authorization is required.' }, 401)
  }
  if (!isAllowedOrigin(request, context.config.port, context.allowedOrigins)) {
    return jsonResponse<ApiErrorResponse>({ error: 'Invalid request origin.' }, 403)
  }

  if (request.method === 'POST' && url.pathname === '/api/live-ticket') {
    return jsonResponse<LiveTicketResponse>(
      {
        ...tickets.issue(),
        url: `ws://127.0.0.1:${String(context.config.port)}${LIVE_PATH}`,
      },
      201
    )
  }

  if (request.method === 'GET' && url.pathname === '/api/status') {
    const counts = context.state.getAccessCounts()
    const lastBackup = context.state.listBackupRuns(1)[0] ?? null
    return jsonResponse<RuntimeStatusResponse>({
      applicationName: context.applicationName,
      publicUrl: context.publicUrl(),
      controlUrl: `http://127.0.0.1:${String(context.config.port)}`,
      accessMode: context.config.access.mode,
      allowedAddressCount: counts.allowed,
      deniedAddressCount: counts.denied,
      pendingRequestCount: counts.pending,
      backupEnabled: Boolean(context.config.backup),
      backupRunning: context.backup?.running ?? false,
      backupIntervalMinutes: context.config.backup?.intervalMinutes ?? null,
      backupRetention: context.config.backup?.retain ?? null,
      lastBackup,
    })
  }

  if (request.method === 'GET' && url.pathname === '/api/access') {
    return jsonResponse<AccessResponse>({
      mode: context.config.access.mode,
      ...context.state.listAccess(),
    })
  }

  const accessAction = url.pathname.match(
    /^\/api\/access\/requests\/([^/]+)\/(approve|deny)$/
  )
  if (request.method === 'POST' && accessAction) {
    const requestId = decodePathSegment(accessAction[1])
    const action = accessAction[2]
    if (!requestId || !action) return notFound()
    if (action === 'approve') {
      return jsonResponse(context.state.approveRequest(requestId))
    }
    return jsonResponse(context.state.denyRequest(requestId))
  }

  const ruleAction = url.pathname.match(/^\/api\/access\/rules\/([^/]+)\/(allow|deny)$/)
  if (request.method === 'POST' && ruleAction) {
    const ruleId = decodePathSegment(ruleAction[1])
    const effect = ruleAction[2]
    if (!ruleId || (effect !== 'allow' && effect !== 'deny')) return notFound()
    return jsonResponse(context.state.setRuleEffect(ruleId, effect))
  }

  const ruleMatch = url.pathname.match(/^\/api\/access\/rules\/([^/]+)$/)
  const ruleId = decodePathSegment(ruleMatch?.[1])
  if (request.method === 'DELETE' && ruleId) {
    context.state.removeRule(ruleId)
    return jsonResponse({ ok: true })
  }

  if (request.method === 'GET' && url.pathname === '/api/backups') {
    return jsonResponse<BackupsResponse>({
      enabled: Boolean(context.config.backup),
      running: context.backup?.running ?? false,
      destination: context.backup?.manager.destination ?? null,
      intervalMinutes: context.config.backup?.intervalMinutes ?? null,
      retain: context.config.backup?.retain ?? null,
      runs: context.state.listBackupRuns(),
    })
  }

  if (request.method === 'GET' && url.pathname === '/api/resources') {
    return jsonResponse<ResourcesResponse>(context.resources.snapshot())
  }

  if (request.method === 'POST' && url.pathname === '/api/backups/run') {
    if (!context.backup) {
      return jsonResponse<ApiErrorResponse>({ error: 'Backups are not configured.' }, 409)
    }
    return jsonResponse(await context.backup.run(), 201)
  }

  return notFound()
}

function upgradeLiveConnection(
  request: Request,
  url: URL,
  server: Bun.Server<ControlSocketData>,
  context: ControlServerContext,
  tickets: LiveTicketStore
): Response | undefined {
  if (!isAllowedOrigin(request, context.config.port, context.allowedOrigins)) {
    return jsonResponse<ApiErrorResponse>({ error: 'Invalid request origin.' }, 403)
  }

  const ticket = url.searchParams.get('ticket')
  if (!ticket || !tickets.consume(ticket)) {
    return jsonResponse<ApiErrorResponse>({ error: 'Live connection authorization failed.' }, 401)
  }

  const upgraded = server.upgrade(request, { data: { connectedAt: Date.now() } })
  return upgraded
    ? undefined
    : jsonResponse<ApiErrorResponse>({ error: 'WebSocket upgrade failed.' }, 400)
}

function hasValidAdminToken(request: Request, expectedToken: string): boolean {
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return false
  const providedToken = authorization.slice('Bearer '.length)
  const provided = Buffer.from(providedToken)
  const expected = Buffer.from(expectedToken)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

function isAllowedControlHost(request: Request, port: number): boolean {
  const host = request.headers.get('host')?.toLowerCase()
  return host === `127.0.0.1:${String(port)}` || host === `localhost:${String(port)}`
}

function isAllowedOrigin(
  request: Request,
  port: number,
  additionalOrigins: readonly string[] = []
): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return true
  return (
    origin === `http://127.0.0.1:${String(port)}` ||
    origin === `http://localhost:${String(port)}` ||
    additionalOrigins.includes(origin)
  )
}

function withSecurityHeaders(response: Response, port: number): Response {
  const headers = new Headers(response.headers)
  headers.set(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:${String(port)} ws://localhost:${String(port)}; frame-ancestors 'none'; base-uri 'none'`
  )
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

function serializeEvent(event: ControlServerEvent): string {
  return JSON.stringify(event)
}

function jsonResponse<T>(value: T, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function jsonError(error: unknown, status: number): Response {
  return jsonResponse<ApiErrorResponse>(
    { error: error instanceof Error ? error.message : String(error) },
    status
  )
}

function notFound(): Response {
  return jsonResponse<ApiErrorResponse>({ error: 'Not Found' }, 404)
}

function decodePathSegment(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}
