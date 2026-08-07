import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { discoverAssets } from './discover-assets'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('discoverAssets', () => {
  test('discovers sorted assets with routes, MIME types, hashes, and cache policy', async () => {
    const directory = await createTemporaryDirectory()
    await mkdir(path.join(directory, 'assets'))
    await writeFile(path.join(directory, 'index.html'), '<h1>Example</h1>')
    await writeFile(path.join(directory, 'logo-on-light.svg'), '<svg/>')
    await writeFile(path.join(directory, 'assets', 'app-AbCd1234.js'), 'console.log("ok")')
    await writeFile(path.join(directory, 'assets', 'ignored.map'), '{}')

    const assets = await discoverAssets({
      directory,
      routePrefix: '/app',
      include: ['**/*'],
      exclude: ['**/*.map'],
      immutable: 'hashed',
    })

    expect(assets.map((asset) => asset.route)).toEqual([
      '/app/assets/app-AbCd1234.js',
      '/app/index.html',
      '/app/logo-on-light.svg',
    ])
    expect(assets[0]).toMatchObject({
      contentType: 'text/javascript;charset=utf-8',
      immutable: true,
    })
    expect(assets[1]).toMatchObject({
      contentType: 'text/html;charset=utf-8',
      immutable: false,
    })
    expect(assets[2]).toMatchObject({
      contentType: 'image/svg+xml',
      immutable: false,
    })
    expect(assets[0]?.hash).toMatch(/^[a-f0-9]+$/)
  })

  test('rejects a missing asset directory', async () => {
    await expect(
      discoverAssets({
        directory: '/definitely/missing/bun-single-compile-assets',
        routePrefix: '/',
        include: ['**/*'],
        exclude: [],
        immutable: 'hashed',
      })
    ).rejects.toThrow('Asset directory does not exist')
  })
})

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-test-'))
  temporaryDirectories.push(directory)
  return directory
}
