import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveCompileConfig } from '../config'
import { generateStagingFiles, generateWorkerStagingFiles } from './staging'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('generateStagingFiles', () => {
  test('generates an executable entry that starts the runtime', async () => {
    const stagingDirectory = await createTemporaryDirectory()
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
      },
      stagingDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [])
    const entry = await readFile(files.entryFile, 'utf8')

    expect(entry).toContain('/runtime/start.ts')
    expect(entry).toContain("from './embedded-assets.gen.ts'")
  })

  test('adds runtime diagnostics only to debug entries', async () => {
    const stagingDirectory = await createTemporaryDirectory()
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
      },
      stagingDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [], { debug: true })
    const entry = await readFile(files.entryFile, 'utf8')

    expect(entry).toContain("process.env.BUN_SINGLE_COMPILE_DEBUG = '1'")
    expect(entry).toContain("console.error('[bun-single-compile debug]'")
    expect(entry).toContain('bunRevision: Bun.revision')
  })
})

describe('generateWorkerStagingFiles', () => {
  test('copies a built worker to the root-level entry name used at runtime', async () => {
    const sourceDirectory = await createTemporaryDirectory()
    const stagingDirectory = await createTemporaryDirectory()
    const workerFile = path.join(sourceDirectory, 'pdf.worker-D8kx2.js')
    const workerSource = `self.onmessage = (event) => postMessage(event.data)\n`
    await writeFile(workerFile, workerSource)

    const entryFiles = await generateWorkerStagingFiles(stagingDirectory, [
      { name: 'pdf', entry: workerFile },
    ])

    expect(entryFiles).toEqual([path.join(stagingDirectory, 'pdf.worker-D8kx2.js')])
    expect(await readFile(entryFiles[0]!, 'utf8')).toBe(workerSource)
  })

  test('rejects workers whose root-level entry names collide', async () => {
    const firstSourceDirectory = await createTemporaryDirectory()
    const secondSourceDirectory = await createTemporaryDirectory()
    const stagingDirectory = await createTemporaryDirectory()
    const fileName = 'shared.worker.js'
    const firstWorker = path.join(firstSourceDirectory, fileName)
    const secondWorker = path.join(secondSourceDirectory, fileName)
    await Promise.all([
      writeFile(firstWorker, 'postMessage("first")\n'),
      writeFile(secondWorker, 'postMessage("second")\n'),
    ])

    await expect(
      generateWorkerStagingFiles(stagingDirectory, [
        { name: 'first', entry: firstWorker },
        { name: 'second', entry: secondWorker },
      ])
    ).rejects.toThrow(`Worker entry file names must be unique: ${fileName}`)
  })
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-staging-'))
  temporaryDirectories.push(directory)
  return directory
}
