import { confirm } from '@inquirer/prompts'
import type {
  RuntimeDiagnostic,
  RuntimeLifecycle,
  RuntimeMigration,
  RuntimeMigrationState,
} from './contracts'
import { createVerifiedSqliteSnapshot, restoreSqliteSnapshot } from './sqlite-snapshot'
import { log } from './terminal'

export type { RuntimeLifecycle } from './contracts'

export type RuntimePreparationResult = 'ready' | 'cancelled'

interface PrepareRuntimeLifecycleOptions {
  applicationName: string
  lifecycle?: RuntimeLifecycle
  reason: 'serve' | 'restore'
  interactive?: boolean
  confirmMigration?: (message: string) => Promise<boolean>
  createSnapshot?: typeof createVerifiedSqliteSnapshot
  restoreSnapshot?: typeof restoreSqliteSnapshot
}

export async function prepareRuntimeLifecycle(
  options: PrepareRuntimeLifecycleOptions
): Promise<RuntimePreparationResult> {
  const migration = options.lifecycle?.migration
  if (migration) {
    const state = readMigrationState(await migration.inspect())
    if (state.status === 'incompatible') {
      throw new Error(`Database migration history is incompatible: ${state.reason}`)
    }

    let backupPath: string | undefined
    if (state.status === 'pending' && options.reason === 'serve') {
      printPendingMigrations(options.applicationName, migration.backup.path, state.pending)
      const interactive =
        options.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)
      if (!interactive) {
        throw new Error(
          'Database migration requires confirmation, but no interactive terminal is available.'
        )
      }

      const confirmMigration =
        options.confirmMigration ??
        ((message: string) => confirm({ message, default: false }))
      let accepted: boolean
      try {
        accepted = await confirmMigration('Create a backup and migrate the database now?')
      } catch (error) {
        if (error instanceof Error && error.name === 'ExitPromptError') {
          log.info('Database migration cancelled. The database was not changed.')
          return 'cancelled'
        }
        throw error
      }
      if (!accepted) {
        log.info('Database migration cancelled. The database was not changed.')
        return 'cancelled'
      }

      const createSnapshot = options.createSnapshot ?? createVerifiedSqliteSnapshot
      backupPath = await createSnapshot({
        source: migration.backup.path,
        destination: migration.backup.destination,
      })
      log.success(`Created verified migration backup: ${backupPath}`)
    }

    try {
      if (state.status === 'pending' || state.status === 'uninitialized') {
        await migration.apply()
        log.success(
          state.status === 'uninitialized'
            ? 'Initialized the application database.'
            : `Applied ${String(state.pending.length)} database migration${state.pending.length === 1 ? '' : 's'}.`
        )
      }
      await migration.verify?.()
    } catch (error) {
      if (!backupPath) throw error
      throw await restoreAfterFailedMigration({
        error,
        close: () => options.lifecycle?.close?.(),
        databasePath: migration.backup.path,
        backupPath,
        restoreSnapshot: options.restoreSnapshot ?? restoreSqliteSnapshot,
      })
    }
  }

  const diagnostics = readDiagnostics(await options.lifecycle?.checkHealth?.())
  const errors: RuntimeDiagnostic[] = []
  for (const diagnostic of diagnostics) {
    if (diagnostic.level === 'warning') {
      log.warning(diagnostic.message)
      printDetails(diagnostic.details)
    } else {
      errors.push(diagnostic)
    }
  }
  if (errors.length > 0) {
    throw new Error(
      errors
        .flatMap((diagnostic) => [diagnostic.message, ...(diagnostic.details ?? [])])
        .join('\n')
    )
  }

  return 'ready'
}

/**
 * Restores the pre-migration snapshot so a failed migration never leaves the application unable to
 * start. The application is closed first because its database connection must not outlive the swap.
 */
async function restoreAfterFailedMigration(options: {
  error: unknown
  close: () => void | Promise<void>
  databasePath: string
  backupPath: string
  restoreSnapshot: typeof restoreSqliteSnapshot
}): Promise<Error> {
  const { databasePath, backupPath } = options
  try {
    await options.close()
    const retainedPath = await options.restoreSnapshot({ snapshot: backupPath, target: databasePath })
    return new Error(
      'Database migration failed. The database was restored from the pre-migration backup and is ' +
        `unchanged; the failed database was kept at ${retainedPath}.`,
      { cause: options.error }
    )
  } catch (restoreError) {
    return new AggregateError(
      [options.error, restoreError],
      'Database migration failed and the database could not be restored automatically. Close the ' +
        `application, then replace ${databasePath} with the backup ${backupPath}.`
    )
  }
}

export function readRuntimeLifecycle(value: unknown): RuntimeLifecycle | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new Error('runtimeLifecycle must be an object.')

  const migration = value.migration
  if (migration !== undefined) readRuntimeMigration(migration)
  if (value.checkHealth !== undefined && typeof value.checkHealth !== 'function') {
    throw new Error('runtimeLifecycle.checkHealth must be a function.')
  }
  if (value.close !== undefined && typeof value.close !== 'function') {
    throw new Error('runtimeLifecycle.close must be a function.')
  }
  const lifecycle = value as unknown as RuntimeLifecycle
  const close = lifecycle.close
  if (!close) return lifecycle
  // A failed migration closes the application before restoring its database; later cleanup is a no-op.
  let closing: Promise<void> | undefined
  return {
    migration: lifecycle.migration,
    checkHealth: lifecycle.checkHealth?.bind(lifecycle),
    close: () => (closing ??= Promise.resolve().then(() => close.call(lifecycle))),
  }
}

function readRuntimeMigration(value: unknown): asserts value is RuntimeMigration {
  if (!isRecord(value)) throw new Error('runtimeLifecycle.migration must be an object.')
  if (typeof value.inspect !== 'function') {
    throw new Error('runtimeLifecycle.migration.inspect must be a function.')
  }
  if (typeof value.apply !== 'function') {
    throw new Error('runtimeLifecycle.migration.apply must be a function.')
  }
  if (value.verify !== undefined && typeof value.verify !== 'function') {
    throw new Error('runtimeLifecycle.migration.verify must be a function.')
  }

  const backup = value.backup
  if (
    !isRecord(backup) ||
    backup.kind !== 'sqlite' ||
    typeof backup.path !== 'string' ||
    !backup.path ||
    typeof backup.destination !== 'string' ||
    !backup.destination
  ) {
    throw new Error(
      'runtimeLifecycle.migration.backup must declare a SQLite path and destination.'
    )
  }
}

function readMigrationState(value: unknown): RuntimeMigrationState {
  if (!isRecord(value) || typeof value.status !== 'string') {
    throw new Error('runtimeLifecycle.migration.inspect returned an invalid state.')
  }
  if (value.status === 'current') return { status: 'current' }
  if (value.status === 'incompatible' && typeof value.reason === 'string' && value.reason) {
    return { status: 'incompatible', reason: value.reason }
  }
  if (
    (value.status === 'pending' || value.status === 'uninitialized') &&
    Array.isArray(value.pending) &&
    value.pending.length > 0 &&
    value.pending.every((item) => typeof item === 'string' && item.length > 0)
  ) {
    return { status: value.status, pending: value.pending as string[] }
  }
  throw new Error('runtimeLifecycle.migration.inspect returned an invalid state.')
}

function readDiagnostics(value: unknown): readonly RuntimeDiagnostic[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new Error('runtimeLifecycle.checkHealth must return an array.')
  }
  for (const diagnostic of value) {
    if (
      !isRecord(diagnostic) ||
      (diagnostic.level !== 'warning' && diagnostic.level !== 'error') ||
      typeof diagnostic.message !== 'string' ||
      !diagnostic.message ||
      (diagnostic.details !== undefined &&
        (!Array.isArray(diagnostic.details) ||
          !diagnostic.details.every((detail) => typeof detail === 'string')))
    ) {
      throw new Error('runtimeLifecycle.checkHealth returned an invalid diagnostic.')
    }
  }
  return value as RuntimeDiagnostic[]
}

function printPendingMigrations(
  applicationName: string,
  databasePath: string,
  pending: readonly string[]
): void {
  console.log('')
  console.log(`${applicationName} requires a database migration before it can start.`)
  console.log(`  Database: ${databasePath}`)
  console.log(`  Pending:  ${String(pending.length)}`)
  for (const migration of pending) console.log(`    - ${migration}`)
  console.log('')
}

function printDetails(details: readonly string[] | undefined): void {
  for (const detail of details ?? []) console.warn(`  - ${detail}`)
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}
