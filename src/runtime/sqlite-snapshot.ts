import { Database } from 'bun:sqlite'
import { lstat, mkdir, rm } from 'node:fs/promises'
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
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
    .toLowerCase()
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
    verifySqlite(destination)
    return destination
  } catch (error) {
    await rm(destination, { force: true })
    throw error
  }
}

function verifySqlite(databasePath: string): void {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    const quickCheck = database.query<Record<string, string>, []>('PRAGMA quick_check').all()
    if (quickCheck.length !== 1 || Object.values(quickCheck[0] ?? {})[0] !== 'ok') {
      throw new Error(`Migration backup failed SQLite quick_check: ${databasePath}`)
    }
    const foreignKeyFailures = database
      .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
      .all()
    if (foreignKeyFailures.length > 0) {
      throw new Error(`Migration backup failed SQLite foreign_key_check: ${databasePath}`)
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
