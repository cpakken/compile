import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readWorkerManifest } from './worker-manifest'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('readWorkerManifest', () => {
  test('resolves worker files relative to a versioned manifest', async () => {
    const directory = await createTemporaryDirectory()
    const workerDirectory = path.join(directory, 'assets')
    const workerFile = path.join(workerDirectory, 'pdf-worker.js')
    const manifestFile = path.join(directory, 'bun-workers.json')
    await mkdir(workerDirectory)
    await writeFile(workerFile, 'self.onmessage = () => {}')
    await writeFile(
      manifestFile,
      JSON.stringify({ version: 1, workers: { pdf: 'assets/pdf-worker.js' } })
    )

    expect(await readWorkerManifest(manifestFile)).toEqual([
      { name: 'pdf', entry: workerFile },
    ])
  })

  test('rejects worker paths outside the manifest directory', async () => {
    const directory = await createTemporaryDirectory()
    const manifestFile = path.join(directory, 'bun-workers.json')
    await writeFile(
      manifestFile,
      JSON.stringify({ version: 1, workers: { pdf: '../pdf-worker.js' } })
    )

    await expect(readWorkerManifest(manifestFile)).rejects.toThrow(
      'must stay inside the manifest directory'
    )
  })

  test('rejects missing worker outputs', async () => {
    const directory = await createTemporaryDirectory()
    const manifestFile = path.join(directory, 'bun-workers.json')
    await writeFile(
      manifestFile,
      JSON.stringify({ version: 1, workers: { pdf: 'assets/missing.js' } })
    )

    await expect(readWorkerManifest(manifestFile)).rejects.toThrow('Worker entry does not exist')
  })
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-workers-'))
  temporaryDirectories.push(directory)
  return directory
}
