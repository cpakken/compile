import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
  test('stages embedded assets and manifest beside the generated entry', async () => {
    const projectDirectory = await createTemporaryDirectory()
    const stagingDirectory = await createTemporaryDirectory()
    const sourceAsset = path.join(projectDirectory, 'dist', 'assets', 'app-1Zyn-wFv.js')
    await mkdir(path.dirname(sourceAsset), { recursive: true })
    await writeFile(sourceAsset, 'console.log("hi")')

    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
      },
      projectDirectory
    )

    const files = await generateStagingFiles(stagingDirectory, config, [
      {
        absolutePath: sourceAsset,
        relativePath: 'assets/app-1Zyn-wFv.js',
        route: '/assets/app-1Zyn-wFv.js',
        contentType: 'text/javascript;charset=utf-8',
        size: 17,
        hash: 'abc123',
        immutable: true,
      },
    ])
    const entry = await readFile(files.entryFile, 'utf8')
    const manifest = JSON.parse(
      await readFile(path.join(files.embeddedDirectory, 'manifest.json'), 'utf8')
    ) as unknown

    expect(entry).toContain('/runtime/start.ts')
    expect(entry).toContain("assetsDirectory: path.join(import.meta.dir, 'embedded')")
    expect(manifest).toEqual([
      {
        route: '/assets/app-1Zyn-wFv.js',
        file: 'assets/app-1Zyn-wFv.js',
        contentType: 'text/javascript;charset=utf-8',
        size: 17,
        hash: 'abc123',
        immutable: true,
      },
    ])
    expect(
      await readFile(path.join(files.embeddedDirectory, 'files', 'assets', 'app-1Zyn-wFv.js'), 'utf8')
    ).toBe('console.log("hi")')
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
