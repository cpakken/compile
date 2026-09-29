import { afterEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createVerifiedSqliteSnapshot, restoreSqliteSnapshot } from './sqlite-snapshot'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('migration SQLite snapshots', () => {
  test('creates an independent, readable snapshot', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-migration-'))
    temporaryDirectories.push(root)
    const source = path.join(root, 'data', 'app.sqlite')
    await mkdir(path.dirname(source), { recursive: true })
    writeValue(source, 'before migration')

    const snapshot = await createVerifiedSqliteSnapshot({
      source,
      destination: path.join(root, 'migration-backups'),
    })
    writeValue(source, 'after migration')

    expect(readValue(snapshot)).toBe('before migration')
    expect(readValue(source)).toBe('after migration')
  })

  test('restores a snapshot and keeps the failed database with its sidecars', async () => {
    const { source, snapshot } = await migratedDatabase()
    await writeFile(`${source}-wal`, 'stale write-ahead log')

    const retained = await restoreSqliteSnapshot({ snapshot, target: source })

    expect((await readdir(path.dirname(source))).sort()).toEqual(
      ['app.sqlite', path.basename(retained), `${path.basename(retained)}-wal`].sort()
    )
    expect(readValue(source)).toBe('before migration')
    expect(readValue(retained)).toBe('after migration')
    expect(readValue(snapshot)).toBe('before migration')
  })

  test('leaves the database in place when the snapshot is unusable', async () => {
    const { source, snapshot } = await migratedDatabase()
    await writeFile(snapshot, 'not a database')

    await expect(restoreSqliteSnapshot({ snapshot, target: source })).rejects.toThrow()

    expect(readValue(source)).toBe('after migration')
    expect(await readdir(path.dirname(source))).toEqual(['app.sqlite'])
  })
})

async function migratedDatabase(): Promise<{ source: string; snapshot: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-migration-'))
  temporaryDirectories.push(root)
  const source = path.join(root, 'data', 'app.sqlite')
  await mkdir(path.dirname(source), { recursive: true })
  writeValue(source, 'before migration')
  const snapshot = await createVerifiedSqliteSnapshot({
    source,
    destination: path.join(root, 'migration-backups'),
  })
  writeValue(source, 'after migration')
  return { source, snapshot }
}

function writeValue(databasePath: string, value: string): void {
  const database = new Database(databasePath, { create: true, strict: true })
  try {
    database.exec('CREATE TABLE IF NOT EXISTS state (value TEXT NOT NULL)')
    database.exec('DELETE FROM state')
    database.query('INSERT INTO state (value) VALUES (?)').run(value)
  } finally {
    database.close()
  }
}

function readValue(databasePath: string): string | undefined {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    return database.query<{ value: string }, []>('SELECT value FROM state').get()?.value
  } finally {
    database.close()
  }
}
