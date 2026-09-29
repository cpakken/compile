import { Database } from 'bun:sqlite'
import { copyFile, lstat, mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'

export interface SqliteSnapshotOptions {
  source: string
  destination: string
}

/** Creates and verifies a committed SQLite snapshot before a runtime migration. */
export async function createVerifiedSqliteSnapshot(
  options: SqliteSnapshotOptions
): Promise<string> {
  const source = path.resolve(process.cwd(), options.source)
  const destinationDirectory = path.resolve(process.cwd(), options.destination)
  const sourceStatus = await lstat(source).catch(() => undefined)
  if (!sourceStatus?.isFile() || sourceStatus.isSymbolicLink()) {
    throw new Error(`Migration backup source is not a regular file: ${options.source}`)
  }
  if (isPathInside(source, destinationDirectory)) {
    throw new Error('Migration backup destination cannot contain the source database.')
  }

  await mkdir(destinationDirectory, { recursive: true })
  const extension = path.extname(source) || '.sqlite'
  const baseName = path.basename(source, path.extname(source))
  const timestamp = fileTimestamp()
  const destination = path.join(
    destinationDirectory,
    `${baseName}.before-migration-${timestamp}-${crypto.randomUUID().slice(0, 8)}${extension}`
  )

  try {
    const database = new Database(source, { readonly: true, strict: true })
    try {
      database.query('VACUUM INTO ?').run(destination)
    } finally {
      database.close()
    }
    verifySqlite(destination, 'Migration backup')
    return destination
  } catch (error) {
    await rm(destination, { force: true })
    throw error
  }
}

export interface SqliteSnapshotRestoreOptions {
  snapshot: string
  target: string
}

const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']

/**
 * Replaces a database with a migration snapshot after a failed migration. The replaced database and
 * its sidecars are kept beside it; if the swap cannot finish, they are moved back so a missing
 * database is never reinitialized as an empty one. Returns the retained database path.
 */
export async function restoreSqliteSnapshot(options: SqliteSnapshotRestoreOptions): Promise<string> {
  const snapshot = path.resolve(process.cwd(), options.snapshot)
  const target = path.resolve(process.cwd(), options.target)
  verifySqlite(snapshot, 'Migration backup')

  const timestamp = fileTimestamp()
  const retained = `${target}.failed-migration-${timestamp}`
  const staged = `${target}.restoring-${timestamp}`
  const moved: Array<{ from: string; to: string }> = []
  try {
    await copyFile(snapshot, staged)
    for (const suffix of ['', ...SQLITE_SIDECAR_SUFFIXES]) {
      const from = `${target}${suffix}`
      if (!(await lstat(from).catch(() => undefined))) continue
      await rename(from, `${retained}${suffix}`)
      moved.push({ from, to: `${retained}${suffix}` })
    }
    await rename(staged, target)
    verifySqlite(target, 'Restored database')
    return retained
  } catch (error) {
    await rm(staged, { force: true })
    if (moved.length > 0) {
      await rm(target, { force: true })
      for (const { from, to } of moved.reverse()) await rename(to, from)
    }
    throw error
  }
}

function fileTimestamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
    .toLowerCase()
}

function verifySqlite(databasePath: string, label: string): void {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    const quickCheck = database.query<Record<string, string>, []>('PRAGMA quick_check').all()
    if (quickCheck.length !== 1 || Object.values(quickCheck[0] ?? {})[0] !== 'ok') {
      throw new Error(`${label} failed SQLite quick_check: ${databasePath}`)
    }
    const foreignKeyFailures = database
      .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
      .all()
    if (foreignKeyFailures.length > 0) {
      throw new Error(`${label} failed SQLite foreign_key_check: ${databasePath}`)
    }
  } finally {
    database.close()
  }
}

function isPathInside(candidate: string, parent: string): boolean {
  const relative = path.relative(parent, candidate)
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  )
}
