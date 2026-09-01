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
  test('generates a control-free executable entry when control is disabled', async () => {
    const stagingDirectory = await createTemporaryDirectory()
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: false,
      },
      stagingDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [])
    const entry = await readFile(files.entryFile, 'utf8')

    expect(files.controlAssetsFile).toBeUndefined()
    expect(entry).toContain('/runtime/start.ts')
    expect(entry).not.toContain('start-with-control')
    expect(entry).not.toContain('embedded-control-assets')
    expect(entry).not.toContain('controlAssets')
  })

  test('generates the controlled entry and control asset module when configured', async () => {
    const stagingDirectory = await createTemporaryDirectory()
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: {},
      },
      stagingDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [])
    const entry = await readFile(files.entryFile, 'utf8')

    expect(files.controlAssetsFile).toBeDefined()
    expect(entry).toContain('/runtime/start-with-control.ts')
    expect(entry).toContain('embedded-control-assets')
    expect(entry).toContain('controlAssets: embeddedControlAssets')
  })

  test('adds runtime diagnostics only to debug entries', async () => {
    const stagingDirectory = await createTemporaryDirectory()
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: false,
      },
      stagingDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [], [], { debug: true })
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
