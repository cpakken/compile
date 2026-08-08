import path from 'node:path'
import { BackupManager, BackupService } from '../backup'
import type { ResolvedControlPlaneConfig, ResolvedRuntimeConfig } from '../config'
import {
  ACCESS_REQUEST_PATH,
  accessPageResponse,
  ControlState,
  handleAccessRequestSubmission,
  isAddressAllowedByPolicy,
} from '../control'
import { startControlServer } from '../control/server'
import { ApplicationGate, ApplicationUnavailableError } from './application-gate'
import { createAssetResponse, type EmbeddedAsset } from './assets'
import { getLocalUrls, getNetworkUrls } from './network'
import { parseHost, parsePort, resolveServerPort } from './startup-config'
import { log, printControlDetails, printStartupDetails } from './terminal'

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

export interface StartRuntimeOptions {
  application: RuntimeApplication
  assets: readonly EmbeddedAsset[]
  controlAssets?: readonly EmbeddedAsset[]
  config: ResolvedRuntimeConfig
  control?: ResolvedControlPlaneConfig
}

type RuntimeCommand =
  | { kind: 'serve' }
  | { kind: 'backup-create' }
  | { kind: 'backup-list' }
  | { kind: 'backup-verify'; backupId: string }
  | { kind: 'backup-restore'; backupId: string }
  | { kind: 'help' }

export async function startRuntime(options: StartRuntimeOptions): Promise<void> {
  let state: ControlState | undefined
  try {
    const command = parseRuntimeCommand(process.argv.slice(2))
    if (command.kind === 'help') {
      printRuntimeHelp()
      return
    }

    if (options.control) {
      state = new ControlState(
        path.resolve(process.cwd(), options.control.stateDirectory, 'control.sqlite')
      )
    }

    if (command.kind !== 'serve') {
      await runOfflineCommand(command, options, state)
      state?.close()
      return
    }

    await serve(options, state)
  } catch (error) {
    state?.close()
    log.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

async function serve(options: StartRuntimeOptions, state: ControlState | undefined): Promise<void> {
  const gate = new ApplicationGate()
  const loadedApplication = await loadRuntimeApplication(options.application)
  await loadedApplication.lifecycle?.migrate?.()
  await loadedApplication.lifecycle?.verifyData?.()

  let publicUrl = ''
  let backup: BackupService | undefined
  let controlServer: Bun.Server<undefined> | undefined

  if (options.control) {
    if (!state) throw new Error('Control state was not initialized.')
    if (options.control.backup) {
      backup = new BackupService(options.config.name, options.control.backup, state, gate)
    }
    const adminToken = state.getOrCreateAdminToken()
    controlServer = startControlServer({
      applicationName: options.config.name,
      publicUrl: () => publicUrl,
      config: options.control,
      assets: options.controlAssets ?? [],
      state,
      backup,
      adminToken,
    })
  }

  try {
    const requestedPort = parsePort(process.env.PORT, options.config.port)
    const hostname = parseHost(process.env.HOST, options.config.host)
    const port = await resolveServerPort(requestedPort, hostname, options.config.fallbackPorts)
    const applicationHandler = createApplicationHandler(
      loadedApplication.handler,
      options.application,
      options.assets
    )

    const server = Bun.serve({
      hostname,
      port,
      async fetch(request, bunServer) {
        try {
          return await handlePublicRequest(
            request,
            bunServer,
            applicationHandler,
            gate,
            options.control,
            state
          )
        } catch (error) {
          if (error instanceof ApplicationUnavailableError) {
            return new Response(error.message, {
              status: 503,
              headers: { 'Retry-After': '2' },
            })
          }
          throw error
        }
      },
      error(error) {
        log.error(`Request error: ${error.message}`)
        return new Response('Internal Server Error', { status: 500 })
      },
    })

    const actualPort = server.port ?? port
    publicUrl = getPreferredPublicUrl(actualPort, hostname)
    if (actualPort !== requestedPort) {
      log.warning(
        `Port ${String(requestedPort)} is unavailable on ${hostname}; using ${String(actualPort)} instead`
      )
    }

    printStartupDetails(options.config.name, actualPort, hostname)
    if (options.control && controlServer && state) {
      printControlDetails(options.control.port, state.getOrCreateAdminToken())
      backup?.startScheduler((error) => {
        log.error(`Scheduled backup failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  } catch (error) {
    backup?.stopScheduler()
    await controlServer?.stop()
    throw error
  }
}

async function handlePublicRequest(
  request: Request,
  server: Bun.Server<undefined>,
  applicationHandler: FetchHandler,
  gate: ApplicationGate,
  control: ResolvedControlPlaneConfig | undefined,
  state: ControlState | undefined
): Promise<Response> {
  if (!control || control.access.mode === 'off') {
    return gate.run(() => applicationHandler(request))
  }
  if (!state) throw new Error('Access control state was not initialized.')

  const address = normalizeClientAddress(server.requestIP(request)?.address)
  if (!address) return new Response('Unable to determine client address.', { status: 403 })
  const ruleEffect = state.getAddressRuleEffect(address)
  const allowed =
    isLoopbackAddress(address) || isAddressAllowedByPolicy(control.access.mode, ruleEffect)
  if (allowed) {
    return gate.run(() => applicationHandler(request))
  }

  if (new URL(request.url).pathname === ACCESS_REQUEST_PATH) {
    return handleAccessRequestSubmission(request, address, state)
  }

  return accessPageResponse(address)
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
  const lifecycle = 'runtimeLifecycle' in loaded ? readLifecycle(loaded.runtimeLifecycle) : undefined
  return { handler: loaded.default, lifecycle }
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
    const fetch = value.fetch as FetchHandlerObject['fetch']
    return (request) => fetch.call(value, request)
  }
  throw new Error(
    'Fetch application entry must default-export a function or an object with fetch().'
  )
}

async function runOfflineCommand(
  command: Exclude<RuntimeCommand, { kind: 'serve' } | { kind: 'help' }>,
  options: StartRuntimeOptions,
  state: ControlState | undefined
): Promise<void> {
  const backupConfig = options.control?.backup
  if (!backupConfig) throw new Error('Backups are not configured for this executable.')
  const manager = new BackupManager(options.config.name, backupConfig)

  if (command.kind === 'backup-create') {
    const runId = state?.startBackupRun()
    try {
      const result = await manager.create()
      if (runId) {
        state?.finishBackupRun(runId, {
          status: 'succeeded',
          backupId: result.id,
          size: result.size,
        })
      }
      console.log(`Created backup ${result.id}`)
    } catch (error) {
      if (runId) {
        state?.finishBackupRun(runId, {
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        })
      }
      throw error
    }
    return
  }

  if (command.kind === 'backup-list') {
    const backups = await manager.list()
    if (backups.length === 0) {
      console.log('No backups found.')
      return
    }
    for (const backup of backups) {
      console.log(`${backup.id}\t${backup.completedAt}\t${String(backup.size)} bytes`)
    }
    return
  }

  if (command.kind === 'backup-verify') {
    const result = await manager.verify(command.backupId)
    console.log(`Verified backup ${result.id}`)
    return
  }

  const result = await manager.restore(command.backupId)
  let validationError: unknown
  try {
    const loadedApplication = await loadRuntimeApplication(options.application)
    try {
      await loadedApplication.lifecycle?.migrate?.()
      await loadedApplication.lifecycle?.verifyData?.()
    } catch (error) {
      validationError = error
    }
    try {
      await loadedApplication.lifecycle?.close?.()
    } catch (error) {
      validationError = validationError
        ? new AggregateError([validationError, error], 'Restore validation and lifecycle cleanup failed.')
        : error
    }
  } catch (error) {
    validationError = error
  }

  if (validationError) {
    try {
      await result.rollback()
    } catch (rollbackError) {
      throw new AggregateError(
        [validationError, rollbackError],
        'Restore validation failed and the previous data could not be fully recovered.'
      )
    }
    throw new Error('Restore validation failed; the previous data was recovered.', {
      cause: validationError,
    })
  }
  console.log(`Restored backup ${result.backupId}`)
  for (const quarantinePath of result.quarantinedPaths) {
    console.log(`Previous data retained at ${quarantinePath}`)
  }
}

function parseRuntimeCommand(args: readonly string[]): RuntimeCommand {
  const normalized = args[0] === 'serve' ? args.slice(1) : args
  if (normalized.length === 0) return { kind: 'serve' }
  if (normalized[0] === '--help' || normalized[0] === '-h' || normalized[0] === 'help') {
    return { kind: 'help' }
  }
  if (normalized[0] !== 'backup') {
    throw new Error(`Unknown runtime command: ${normalized.join(' ')}`)
  }

  switch (normalized[1]) {
    case 'create':
      return { kind: 'backup-create' }
    case 'list':
      return { kind: 'backup-list' }
    case 'verify':
      if (!normalized[2]) throw new Error('backup verify requires a backup id.')
      return { kind: 'backup-verify', backupId: normalized[2] }
    case 'restore':
      if (!normalized[2]) throw new Error('backup restore requires a backup id.')
      return { kind: 'backup-restore', backupId: normalized[2] }
    default:
      throw new Error(`Unknown backup command: ${normalized.slice(1).join(' ')}`)
  }
}

function printRuntimeHelp(): void {
  console.log(`Usage:
  executable                         Start the application
  executable backup create           Create an offline backup
  executable backup list             List available backups
  executable backup verify <id>      Verify an available backup
  executable backup restore <id>     Restore, migrate, and verify a backup`)
}

function normalizeClientAddress(address: string | undefined): string | undefined {
  if (!address) return undefined
  return address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
}

function isLoopbackAddress(address: string): boolean {
  return address === '127.0.0.1' || address === '::1'
}

function getPreferredPublicUrl(port: number, hostname: string): string {
  return getNetworkUrls(port, hostname)[0] ?? getLocalUrls(port, hostname)[0] ?? ''
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}
