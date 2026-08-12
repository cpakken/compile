import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveCompileConfig } from '../config'
import { generateStagingFiles } from './staging'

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
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-staging-'))
  temporaryDirectories.push(directory)
  return directory
}
