import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedBackupConfig, ResolvedDataResource } from '../config'
import {
  BACKUP_FORMAT_VERSION,
  type BackupFileManifest,
  type BackupManifest,
  type BackupResourceManifest,
  type BackupSummary,
} from './manifest'

const MANIFEST_FILE = 'manifest.json'

export interface RestoreResult {
  backupId: string
  quarantinedPaths: string[]
  rollback(): Promise<void>
}

export class BackupManager {
  readonly #applicationName: string
  readonly #config: ResolvedBackupConfig

  constructor(applicationName: string, config: ResolvedBackupConfig) {
    this.#applicationName = applicationName
    this.#config = config
  }

  get destination(): string {
    return resolveRuntimePath(this.#config.destination)
  }

  async create(): Promise<BackupSummary> {
    const destination = this.destination
    const resources = this.#config.resources.map(resolveResource)
    await validateBackupLayout(destination, resources)
    await mkdir(destination, { recursive: true })

    const createdAt = new Date()
    const id = createBackupId(this.#applicationName, createdAt)
    const finalDirectory = path.join(destination, id)
    const partialDirectory = path.join(destination, `.${id}.partial`)
    await mkdir(path.join(partialDirectory, 'resources'), { recursive: true })

    try {
      const resourceManifests: BackupResourceManifest[] = []
      for (const resource of resources) {
        resourceManifests.push(await snapshotResource(resource, partialDirectory))
      }

      const manifest: BackupManifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        id,
        applicationName: this.#applicationName,
        createdAt: createdAt.toISOString(),
        completedAt: new Date().toISOString(),
        resources: resourceManifests,
      }
      await writeFile(
        path.join(partialDirectory, MANIFEST_FILE),
        `${JSON.stringify(manifest, null, 2)}\n`,
        { flag: 'wx' }
      )
      await verifyBackupDirectory(
        partialDirectory,
        this.#config.resources,
        this.#applicationName,
        id
      )
      await rename(partialDirectory, finalDirectory)
      await this.applyRetention()

      return summarizeManifest(manifest)
    } catch (error) {
      await rm(partialDirectory, { recursive: true, force: true })
      throw error
    }
  }

  async list(): Promise<BackupSummary[]> {
    const entries = await readdir(this.destination, { withFileTypes: true }).catch(() => [])
    const backups: BackupSummary[] = []

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const manifest = await readBackupManifest(path.join(this.destination, entry.name)).catch(
        () => undefined
      )
      if (
        manifest?.applicationName === this.#applicationName &&
        manifest.id === entry.name
      ) {
        backups.push(summarizeManifest(manifest))
      }
    }

    return backups.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  async verify(backupId: string): Promise<BackupSummary> {
    const directory = this.#backupDirectory(backupId)
    const manifest = await verifyBackupDirectory(
      directory,
      this.#config.resources,
      this.#applicationName,
      backupId
    )
    return summarizeManifest(manifest)
  }

  async restore(backupId: string): Promise<RestoreResult> {
    const backupDirectory = this.#backupDirectory(backupId)
    const manifest = await verifyBackupDirectory(
      backupDirectory,
      this.#config.resources,
      this.#applicationName,
      backupId
    )
    const resourceManifestById = new Map(
      manifest.resources.map((resource) => [resource.id, resource])
    )
    const restoreId = crypto.randomUUID()
    const prepared: PreparedRestore[] = []

    try {
      for (const configuredResource of this.#config.resources) {
        const resourceManifest = resourceManifestById.get(configuredResource.id)
        if (!resourceManifest) {
          throw new Error(`Backup is missing resource: ${configuredResource.id}`)
        }
        prepared.push(
          await prepareRestore(
            configuredResource,
            resourceManifest,
            backupDirectory,
            restoreId
          )
        )
      }

      const swapped: PreparedRestore[] = []
      try {
        for (const item of prepared) {
          swapped.push(item)
          await mkdir(path.dirname(item.targetPath), { recursive: true })
          for (const sidecar of item.sidecars) {
            if (await pathExists(sidecar.targetPath)) {
              await rename(sidecar.targetPath, sidecar.quarantinePath)
              sidecar.quarantined = true
            }
          }
          if (await pathExists(item.targetPath)) {
            await rename(item.targetPath, item.quarantinePath)
            item.quarantined = true
          }
          await rename(item.stagedPath, item.targetPath)
        }
      } catch (error) {
        await rollbackPreparedRestore(swapped)
        throw error
      }

      await removeSqliteSidecars(this.#config.resources)
      let rolledBack = false
      return {
        backupId,
        quarantinedPaths: prepared
          .flatMap((item) => [
            ...(item.quarantined ? [item.quarantinePath] : []),
            ...item.sidecars
              .filter((sidecar) => sidecar.quarantined)
              .map((sidecar) => sidecar.quarantinePath),
          ]),
        async rollback() {
          if (rolledBack) return
          await rollbackPreparedRestore(prepared)
          rolledBack = true
        },
      }
    } catch (error) {
      for (const item of prepared) {
        await rm(item.stagedPath, { recursive: true, force: true })
      }
      throw error
    }
  }

  async applyRetention(): Promise<void> {
    const backups = await this.list()
    for (const backup of backups.slice(this.#config.retain)) {
      await rm(this.#backupDirectory(backup.id), { recursive: true, force: true })
    }
  }

  #backupDirectory(backupId: string): string {
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(backupId)) {
      throw new Error('Invalid backup id.')
    }
    return path.join(this.destination, backupId)
  }
}

interface ResolvedRuntimeResource extends ResolvedDataResource {
  absolutePath: string
}

interface PreparedRestore {
  targetPath: string
  stagedPath: string
  quarantinePath: string
  quarantined: boolean
  sidecars: PreparedSidecar[]
}

interface PreparedSidecar {
  targetPath: string
  quarantinePath: string
  quarantined: boolean
}

function resolveResource(resource: ResolvedDataResource): ResolvedRuntimeResource {
  return { ...resource, absolutePath: resolveRuntimePath(resource.path) }
}

async function validateBackupLayout(
  destination: string,
  resources: readonly ResolvedRuntimeResource[]
): Promise<void> {
  for (const resource of resources) {
    const status = await lstat(resource.absolutePath).catch(() => undefined)
    if (!status) throw new Error(`Backup resource does not exist: ${resource.path}`)
    if (status.isSymbolicLink()) {
      throw new Error(`Backup resource cannot be a symbolic link: ${resource.path}`)
    }
    if (resource.kind === 'directory' && !status.isDirectory()) {
      throw new Error(`Backup directory resource is not a directory: ${resource.path}`)
    }
    if (resource.kind !== 'directory' && !status.isFile()) {
      throw new Error(`Backup file resource is not a file: ${resource.path}`)
    }

    if (
      isPathInside(destination, resource.absolutePath) ||
      isPathInside(resource.absolutePath, destination)
    ) {
      throw new Error(`Backup destination conflicts with resource: ${resource.path}`)
    }
  }

  for (const [index, resource] of resources.entries()) {
    for (const other of resources.slice(index + 1)) {
      if (
        isPathInside(resource.absolutePath, other.absolutePath) ||
        isPathInside(other.absolutePath, resource.absolutePath)
      ) {
        throw new Error(`Backup resources overlap: ${resource.path} and ${other.path}`)
      }
    }
  }
}

async function snapshotResource(
  resource: ResolvedRuntimeResource,
  backupDirectory: string
): Promise<BackupResourceManifest> {
  const extension = resource.kind === 'directory' ? '' : path.extname(resource.absolutePath)
  const backupPath = path.posix.join('resources', `${resource.id}${extension}`)
  const destinationPath = path.join(backupDirectory, ...backupPath.split('/'))

  if (resource.kind === 'directory') {
    await copyDirectory(resource.absolutePath, destinationPath)
  } else if (resource.kind === 'sqlite') {
    await mkdir(path.dirname(destinationPath), { recursive: true })
    const database = new Database(resource.absolutePath, { readonly: true, strict: true })
    try {
      database.query('VACUUM INTO ?').run(destinationPath)
    } finally {
      database.close()
    }
  } else {
    await mkdir(path.dirname(destinationPath), { recursive: true })
    await copyFile(resource.absolutePath, destinationPath)
  }

  return {
    id: resource.id,
    kind: resource.kind,
    backupPath,
    files: await hashPath(destinationPath),
  }
}

async function copyDirectory(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  const entries = await readdir(source, { withFileTypes: true })

  for (const entry of entries) {
    const sourcePath = path.join(source, entry.name)
    const destinationPath = path.join(destination, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error(`Backup directory contains a symbolic link: ${sourcePath}`)
    }
    if (entry.isDirectory()) {
      await copyDirectory(sourcePath, destinationPath)
    } else if (entry.isFile()) {
      await copyFile(sourcePath, destinationPath)
    } else {
      throw new Error(`Backup directory contains an unsupported entry: ${sourcePath}`)
    }
  }
}

async function hashPath(targetPath: string): Promise<BackupFileManifest[]> {
  const status = await lstat(targetPath)
  if (status.isSymbolicLink()) {
    throw new Error(`Backup contains an unexpected symbolic link: ${targetPath}`)
  }
  if (status.isFile()) {
    return [await hashFile(targetPath, path.basename(targetPath))]
  }
  if (!status.isDirectory()) {
    throw new Error(`Backup contains an unsupported resource: ${targetPath}`)
  }

  const files: BackupFileManifest[] = []
  await collectHashes(targetPath, targetPath, files)
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

async function collectHashes(
  root: string,
  directory: string,
  files: BackupFileManifest[]
): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error(`Backup contains an unexpected symbolic link: ${absolutePath}`)
    }
    if (entry.isDirectory()) {
      await collectHashes(root, absolutePath, files)
    } else if (entry.isFile()) {
      files.push(await hashFile(absolutePath, toPosixPath(path.relative(root, absolutePath))))
    }
  }
}

async function hashFile(absolutePath: string, relativePath: string): Promise<BackupFileManifest> {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(absolutePath)) {
    size += chunk.byteLength
    hash.update(chunk)
  }
  return {
    path: relativePath,
    size,
    sha256: hash.digest('hex'),
  }
}

async function verifyBackupDirectory(
  directory: string,
  configuredResources: readonly ResolvedDataResource[],
  applicationName: string,
  expectedBackupId: string
): Promise<BackupManifest> {
  const manifest = await readBackupManifest(directory)
  if (manifest.applicationName !== applicationName || manifest.id !== expectedBackupId) {
    throw new Error('Backup identity does not match the current executable configuration.')
  }
  const configuredById = new Map(configuredResources.map((resource) => [resource.id, resource]))
  if (manifest.resources.length !== configuredResources.length) {
    throw new Error('Backup resource set does not match the current executable configuration.')
  }

  for (const resource of manifest.resources) {
    const configured = configuredById.get(resource.id)
    if (!configured || configured.kind !== resource.kind) {
      throw new Error(`Backup resource is incompatible with current configuration: ${resource.id}`)
    }
    const resourcePath = safeBackupResourcePath(directory, resource.backupPath)
    const actualFiles = await hashPath(resourcePath)
    if (JSON.stringify(actualFiles) !== JSON.stringify(resource.files)) {
      throw new Error(`Backup checksum verification failed for resource: ${resource.id}`)
    }
    if (resource.kind === 'sqlite') verifySqlite(resourcePath)
  }

  return manifest
}

async function readBackupManifest(directory: string): Promise<BackupManifest> {
  const manifestPath = path.join(directory, MANIFEST_FILE)
  const value: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (!isRecord(value) || value.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new Error(`Unsupported or invalid backup manifest: ${manifestPath}`)
  }
  if (!isBackupManifest(value)) {
    throw new Error(`Invalid backup manifest: ${manifestPath}`)
  }
  return value
}

function isBackupManifest(value: unknown): value is BackupManifest {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
    typeof value.applicationName !== 'string' ||
    typeof value.createdAt !== 'string' ||
    !isIsoDate(value.createdAt) ||
    typeof value.completedAt !== 'string' ||
    !isIsoDate(value.completedAt) ||
    !Array.isArray(value.resources)
  ) {
    return false
  }

  const resourceIds = new Set<string>()
  for (const resource of value.resources) {
    if (!isBackupResourceManifest(resource) || resourceIds.has(resource.id)) return false
    resourceIds.add(resource.id)
  }
  return true
}

function isBackupResourceManifest(value: unknown): value is BackupResourceManifest {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.id) ||
    (value.kind !== 'sqlite' && value.kind !== 'directory' && value.kind !== 'file') ||
    typeof value.backupPath !== 'string' ||
    !isSafeRelativePath(value.backupPath) ||
    !Array.isArray(value.files)
  ) {
    return false
  }

  const filePaths = new Set<string>()
  for (const file of value.files) {
    if (
      !isRecord(file) ||
      typeof file.path !== 'string' ||
      !isSafeRelativePath(file.path) ||
      !Number.isSafeInteger(file.size) ||
      (file.size as number) < 0 ||
      typeof file.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      filePaths.has(file.path)
    ) {
      return false
    }
    filePaths.add(file.path)
  }
  return true
}

function isIsoDate(value: string): boolean {
  return Number.isFinite(Date.parse(value))
}

function isSafeRelativePath(value: string): boolean {
  if (!value || value.includes('\\')) return false
  const normalized = path.posix.normalize(value)
  return normalized === value && normalized !== '..' && !normalized.startsWith('../') && !path.posix.isAbsolute(normalized)
}

function verifySqlite(databasePath: string): void {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    const quickCheck = database.query<Record<string, string>, []>('PRAGMA quick_check').all()
    if (quickCheck.length !== 1 || Object.values(quickCheck[0] ?? {})[0] !== 'ok') {
      throw new Error(`SQLite quick_check failed: ${databasePath}`)
    }
    const foreignKeyFailures = database
      .query<Record<string, unknown>, []>('PRAGMA foreign_key_check')
      .all()
    if (foreignKeyFailures.length > 0) {
      throw new Error(`SQLite foreign_key_check failed: ${databasePath}`)
    }
  } finally {
    database.close()
  }
}

async function prepareRestore(
  configured: ResolvedDataResource,
  manifest: BackupResourceManifest,
  backupDirectory: string,
  restoreId: string
): Promise<PreparedRestore> {
  const targetPath = resolveRuntimePath(configured.path)
  const stagedPath = `${targetPath}.restore-${restoreId}.partial`
  const quarantinePath = `${targetPath}.before-restore-${restoreId}`
  const backupPath = safeBackupResourcePath(backupDirectory, manifest.backupPath)
  await mkdir(path.dirname(stagedPath), { recursive: true })

  if (configured.kind === 'directory') {
    await copyDirectory(backupPath, stagedPath)
  } else {
    await copyFile(backupPath, stagedPath)
  }
  if (configured.kind === 'sqlite') {
    verifySqlite(stagedPath)
  }

  return {
    targetPath,
    stagedPath,
    quarantinePath,
    quarantined: false,
    sidecars:
      configured.kind === 'sqlite'
        ? ['-wal', '-shm', '-journal'].map((suffix) => ({
            targetPath: `${targetPath}${suffix}`,
            quarantinePath: `${quarantinePath}${suffix}`,
            quarantined: false,
          }))
        : [],
  }
}

async function removeSqliteSidecars(resources: readonly ResolvedDataResource[]): Promise<void> {
  for (const resource of resources) {
    if (resource.kind !== 'sqlite') continue
    const databasePath = resolveRuntimePath(resource.path)
    for (const suffix of ['-wal', '-shm', '-journal']) {
      await rm(`${databasePath}${suffix}`, { force: true })
    }
  }
}

async function rollbackPreparedRestore(items: readonly PreparedRestore[]): Promise<void> {
  const errors: unknown[] = []
  for (const item of items.toReversed()) {
    await collectRollbackError(errors, () =>
      rm(item.targetPath, { recursive: true, force: true })
    )
    for (const sidecar of item.sidecars) {
      await collectRollbackError(errors, () => rm(sidecar.targetPath, { force: true }))
    }
    if (item.quarantined && (await pathExists(item.quarantinePath))) {
      await collectRollbackError(errors, () => rename(item.quarantinePath, item.targetPath))
    }
    for (const sidecar of item.sidecars) {
      if (sidecar.quarantined && (await pathExists(sidecar.quarantinePath))) {
        await collectRollbackError(errors, () =>
          rename(sidecar.quarantinePath, sidecar.targetPath)
        )
      }
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, 'Unable to roll back every data resource.')
}

async function collectRollbackError(
  errors: unknown[],
  operation: () => Promise<unknown>
): Promise<void> {
  try {
    await operation()
  } catch (error) {
    errors.push(error)
  }
}

function safeBackupResourcePath(directory: string, relativePath: string): string {
  const resolved = path.resolve(directory, relativePath)
  if (!isPathInside(resolved, directory)) throw new Error('Backup resource path escapes its archive.')
  return resolved
}

function summarizeManifest(manifest: BackupManifest): BackupSummary {
  return {
    id: manifest.id,
    createdAt: manifest.createdAt,
    completedAt: manifest.completedAt,
    size: manifest.resources.reduce(
      (total, resource) =>
        total + resource.files.reduce((resourceTotal, file) => resourceTotal + file.size, 0),
      0
    ),
  }
}

function createBackupId(applicationName: string, createdAt: Date): string {
  const name = applicationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const timestamp = createdAt
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
    .toLowerCase()
  return `${name || 'application'}-${timestamp}-${crypto.randomUUID().slice(0, 8)}`
}

function resolveRuntimePath(value: string): string {
  return path.resolve(process.cwd(), value)
}

function isPathInside(candidate: string, parent: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

async function pathExists(value: string): Promise<boolean> {
  return Boolean(await stat(value).catch(() => undefined))
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join(path.posix.sep)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
