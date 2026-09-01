import path from 'node:path'
import { BackupManager, BackupService } from '../backup'
import type { ResolvedControlPlaneConfig, ResolvedRuntimeConfig } from '../config'
import {
  ACCESS_REQUEST_PATH,
  accessPageResponse,
  ControlEventHub,
  ControlState,
  handleAccessRequestSubmission,
  isAddressAllowedByPolicy,
} from '../control'
import { startControlServer, type ControlServerHandle } from '../control/server'
import {
  RequestMetrics,
  ResourceMonitor,
  type MonitoredDiskPath,
} from '../monitoring'
import { ApplicationGate, ApplicationUnavailableError } from './application-gate'
import type { EmbeddedAsset } from './assets'
import {
  createApplicationHandler,
  loadRuntimeApplication,
  startPublicServer,
  type FetchHandler,
  type RuntimeApplication,
} from './core'
import { prepareRuntimeLifecycle } from './lifecycle'
import { log, printControlDetails, waitForFatalErrorAcknowledgement } from './terminal'

export interface StartControlledRuntimeOptions {
  application: RuntimeApplication
  assets: readonly EmbeddedAsset[]
  controlAssets: readonly EmbeddedAsset[]
  config: ResolvedRuntimeConfig
  control: ResolvedControlPlaneConfig
  controlAllowedOrigins?: readonly string[]
}

type RuntimeCommand =
  | { kind: 'serve' }
  | { kind: 'backup-create' }
  | { kind: 'backup-list' }
  | { kind: 'backup-verify'; backupId: string }
  | { kind: 'backup-restore'; backupId: string }
  | { kind: 'help' }

export async function startRuntime(options: StartControlledRuntimeOptions): Promise<void> {
  let state: ControlState | undefined
  const controlEvents = new ControlEventHub()
  try {
    const command = parseRuntimeCommand(process.argv.slice(2))
    if (command.kind === 'help') {
      printRuntimeHelp()
      return
    }

    state = new ControlState(
      path.resolve(process.cwd(), options.control.stateDirectory, 'control.sqlite'),
      {
        onAccessChanged: (reason) =>
          controlEvents.publish({ type: 'access.changed', reason }),
      }
    )

    if (command.kind !== 'serve') {
      await runOfflineCommand(command, options, state)
      state.close()
      return
    }

    const started = await serve(options, state, controlEvents)
    if (!started) state.close()
  } catch (error) {
    state?.close()
    log.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    await waitForFatalErrorAcknowledgement()
  }
}

async function serve(
  options: StartControlledRuntimeOptions,
  state: ControlState,
  controlEvents: ControlEventHub
): Promise<boolean> {
  const gate = new ApplicationGate()
  const loadedApplication = await loadRuntimeApplication(options.application)
  const preparation = await prepareRuntimeLifecycle({
    applicationName: options.config.name,
    lifecycle: loadedApplication.lifecycle,
    reason: 'serve',
  })
  if (preparation === 'cancelled') {
    await loadedApplication.lifecycle?.close?.()
    return false
  }

  let publicUrl = ''
  let backup: BackupService | undefined
  let controlServer: ControlServerHandle | undefined
  let resources: ResourceMonitor | undefined
  const requestMetrics = new RequestMetrics()

  try {
    if (options.control.backup) {
      backup = new BackupService(options.config.name, options.control.backup, state, gate)
    }
    const diskPaths: MonitoredDiskPath[] = [
      { label: 'Runtime data', path: process.cwd() },
    ]
    if (backup) {
      diskPaths.push({ label: 'Backups', path: backup.manager.destination })
    }
    resources = new ResourceMonitor({ requestMetrics, events: controlEvents, diskPaths })
    await resources.start()
    const adminToken = state.getOrCreateAdminToken()
    controlServer = startControlServer({
      applicationName: options.config.name,
      publicUrl: () => publicUrl,
      config: options.control,
      assets: options.controlAssets,
      state,
      backup,
      resources,
      events: controlEvents,
      allowedOrigins: options.controlAllowedOrigins ?? [],
      adminToken,
    })

    const applicationHandler = createApplicationHandler(
      loadedApplication.handler,
      options.application,
      options.assets
    )

    const publicServer = await startPublicServer({
      config: options.config,
      async fetch(request, { clientAddress }) {
        requestMetrics.recordRequest()
        try {
          return await handlePublicRequest(
            request,
            clientAddress,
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
    })
    publicUrl = publicServer.publicUrl
    printControlDetails(options.control.port, adminToken)
    backup?.startScheduler((error) => {
      log.error(`Scheduled backup failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return true
  } catch (error) {
    backup?.stopScheduler()
    resources?.stop()
    await controlServer?.stop()
    throw error
  }
}

async function handlePublicRequest(
  request: Request,
  clientAddress: string | undefined,
  applicationHandler: FetchHandler,
  gate: ApplicationGate,
  control: ResolvedControlPlaneConfig,
  state: ControlState
): Promise<Response> {
  if (control.access.mode === 'off') {
    return gate.run(() => applicationHandler(request))
  }

  if (!clientAddress) return new Response('Unable to determine client address.', { status: 403 })
  const ruleEffect = state.getAddressRuleEffect(clientAddress)
  const allowed =
    isLoopbackAddress(clientAddress) || isAddressAllowedByPolicy(control.access.mode, ruleEffect)
  if (allowed) {
    return gate.run(() => applicationHandler(request))
  }

  if (new URL(request.url).pathname === ACCESS_REQUEST_PATH) {
    return handleAccessRequestSubmission(request, clientAddress, state)
  }

  return accessPageResponse(clientAddress)
}

async function runOfflineCommand(
  command: Exclude<RuntimeCommand, { kind: 'serve' } | { kind: 'help' }>,
  options: StartControlledRuntimeOptions,
  state: ControlState
): Promise<void> {
  const backupConfig = options.control.backup
  if (!backupConfig) throw new Error('Backups are not configured for this executable.')
  const manager = new BackupManager(options.config.name, backupConfig)

  if (command.kind === 'backup-create') {
    const runId = state.startBackupRun()
    try {
      const result = await manager.create()
      if (runId) {
        state.finishBackupRun(runId, {
          status: 'succeeded',
          backupId: result.id,
          size: result.size,
        })
      }
      console.log(`Created backup ${result.id}`)
    } catch (error) {
      if (runId) {
        state.finishBackupRun(runId, {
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
      const preparation = await prepareRuntimeLifecycle({
        applicationName: options.config.name,
        lifecycle: loadedApplication.lifecycle,
        reason: 'restore',
      })
      if (preparation === 'cancelled') {
        throw new Error('Restore preparation was unexpectedly cancelled.')
      }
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

function isLoopbackAddress(address: string): boolean {
  return address === '127.0.0.1' || address === '::1'
}
