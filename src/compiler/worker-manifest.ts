import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

export interface WorkerEntrypoint {
  name: string
  entry: string
}

export async function readWorkerManifest(manifestPath: string): Promise<WorkerEntrypoint[]> {
  const source = await readFile(manifestPath, 'utf8').catch((error: unknown) => {
    throw new Error(`Could not read worker manifest ${manifestPath}: ${errorMessage(error)}`)
  })

  let input: unknown
  try {
    input = JSON.parse(source)
  } catch (error) {
    throw new Error(`Worker manifest is not valid JSON: ${manifestPath}: ${errorMessage(error)}`)
  }

  const manifest = readRecord(input, 'Worker manifest')
  if (manifest.version !== 1) throw new Error('Worker manifest version must be 1.')

  const workers = readRecord(manifest.workers, 'Worker manifest workers')
  const entries = Object.entries(workers).sort(([left], [right]) => left.localeCompare(right))
  if (entries.length === 0) throw new Error('Worker manifest must contain at least one worker.')

  const manifestDirectory = path.dirname(manifestPath)
  const resolvedEntries: WorkerEntrypoint[] = []
  const seenFiles = new Set<string>()

  for (const [name, value] of entries) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      throw new Error(
        `Worker name must use lowercase letters, numbers, and single hyphens: ${name}`
      )
    }

    const relativePath = readNonEmptyString(value, `Worker manifest entry ${name}`)
    const entry = resolveManifestPath(manifestDirectory, relativePath, name)
    if (seenFiles.has(entry)) {
      throw new Error(`Worker manifest maps more than one worker to the same file: ${relativePath}`)
    }

    const entryStat = await stat(entry).catch(() => undefined)
    if (!entryStat?.isFile()) throw new Error(`Worker entry does not exist: ${entry}`)

    seenFiles.add(entry)
    resolvedEntries.push({ name, entry })
  }

  return resolvedEntries
}

function resolveManifestPath(directory: string, value: string, name: string): string {
  if (path.isAbsolute(value)) {
    throw new Error(`Worker manifest entry ${name} must be relative to the manifest.`)
  }

  const entry = path.resolve(directory, value)
  const relativeEntry = path.relative(directory, entry)
  if (
    relativeEntry === '..' ||
    relativeEntry.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeEntry)
  ) {
    throw new Error(`Worker manifest entry ${name} must stay inside the manifest directory.`)
  }

  return entry
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  throw new Error(`${label} must be an object.`)
}

function readNonEmptyString(value: unknown, label: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  throw new Error(`${label} must be a non-empty string.`)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
