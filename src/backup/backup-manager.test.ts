import { afterEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BackupManager } from './backup-manager'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('BackupManager', () => {
  test('snapshots declared resources, restores them, and can roll back the restore', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-backup-'))
    temporaryDirectories.push(root)
    const databasePath = path.join(root, 'data', 'app.sqlite')
    const documentsPath = path.join(root, 'data', 'documents')
    const unmanagedPath = path.join(root, 'data', 'unmanaged', 'keep.txt')
    await mkdir(documentsPath, { recursive: true })
    await mkdir(path.dirname(unmanagedPath), { recursive: true })
    await writeFile(path.join(documentsPath, 'transaction.pdf'), 'snapshot document')
    await writeFile(unmanagedPath, 'unmanaged material')
    writeDatabaseValue(databasePath, 'snapshot database')

    const manager = new BackupManager('Example', {
      destination: path.join(root, 'backups'),
      retain: 10,
      resources: [
        { id: 'database', kind: 'sqlite', path: databasePath },
        { id: 'documents', kind: 'directory', path: documentsPath },
      ],
    })
    const backup = await manager.create()

    writeDatabaseValue(databasePath, 'current database')
    await writeFile(path.join(documentsPath, 'transaction.pdf'), 'current document')
    await writeFile(unmanagedPath, 'current unmanaged material')
    await writeFile(`${databasePath}-journal`, 'current journal')

    const restore = await manager.restore(backup.id)
    expect(readDatabaseValue(databasePath)).toBe('snapshot database')
    expect(await readFile(path.join(documentsPath, 'transaction.pdf'), 'utf8')).toBe(
      'snapshot document'
    )
    expect(await readFile(unmanagedPath, 'utf8')).toBe('current unmanaged material')
    expect(restore.quarantinedPaths.some((value) => value.endsWith('-journal'))).toBe(true)

    await restore.rollback()
    expect(await readFile(`${databasePath}-journal`, 'utf8')).toBe('current journal')
    await rm(`${databasePath}-journal`)
    expect(readDatabaseValue(databasePath)).toBe('current database')
    expect(await readFile(path.join(documentsPath, 'transaction.pdf'), 'utf8')).toBe(
      'current document'
    )
  })
})

function writeDatabaseValue(databasePath: string, value: string): void {
  const database = new Database(databasePath, { create: true, strict: true })
  try {
    database.exec('CREATE TABLE IF NOT EXISTS state (value TEXT NOT NULL)')
    database.exec('DELETE FROM state')
    database.query('INSERT INTO state (value) VALUES (?)').run(value)
  } finally {
    database.close()
  }
}

function readDatabaseValue(databasePath: string): string | undefined {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    return database.query<{ value: string }, []>('SELECT value FROM state').get()?.value
  } finally {
    database.close()
  }
}
