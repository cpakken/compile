import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createAssetResponse, type EmbeddedAsset, loadEmbeddedAssets } from './assets'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('embedded assets', () => {
  test('loads forward-slash manifest entries into native file paths', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-test-'))
    temporaryDirectories.push(directory)
    const nestedFile = path.join(directory, 'files', 'assets', 'app-1Zyn-wFv.js')
    await mkdir(path.dirname(nestedFile), { recursive: true })
    await writeFile(nestedFile, 'console.log("loaded")')
    await writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify([
        {
          route: '/assets/app-1Zyn-wFv.js',
          file: 'assets/app-1Zyn-wFv.js',
          contentType: 'text/javascript;charset=utf-8',
          size: 21,
          hash: 'deadbeef',
          immutable: true,
        },
      ])
    )

    const [asset] = loadEmbeddedAssets(directory)
    expect(asset?.path).toBe(nestedFile)
    const response = createAssetResponse(asset!, new Request('http://localhost/assets/app-1Zyn-wFv.js'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('console.log("loaded")')
  })

  test('serves GET and HEAD requests with cache headers', async () => {
    const asset = await createAsset('asset contents', true)

    const getResponse = createAssetResponse(asset, new Request('http://localhost/app.js'))
    expect(getResponse.status).toBe(200)
    expect(await getResponse.text()).toBe('asset contents')
    expect(getResponse.headers.get('content-type')).toBe('text/plain;charset=utf-8')
    expect(getResponse.headers.get('cache-control')).toContain('immutable')

    const headResponse = createAssetResponse(
      asset,
      new Request('http://localhost/app.js', { method: 'HEAD' })
    )
    expect(await headResponse.text()).toBe('')
    expect(headResponse.headers.get('content-length')).toBe(String(asset.size))
  })

  test('handles conditional and unsupported requests', async () => {
    const asset = await createAsset('asset contents', false)
    const etag = `W/"${asset.hash}"`

    const notModifiedResponse = createAssetResponse(
      asset,
      new Request('http://localhost/app.js', { headers: { 'If-None-Match': etag } })
    )
    expect(notModifiedResponse.status).toBe(304)

    const postResponse = createAssetResponse(
      asset,
      new Request('http://localhost/app.js', { method: 'POST' })
    )
    expect(postResponse.status).toBe(405)
    expect(postResponse.headers.get('allow')).toBe('GET, HEAD')
  })
})

async function createAsset(contents: string, immutable: boolean): Promise<EmbeddedAsset> {
  const directory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-test-'))
  temporaryDirectories.push(directory)
  const filePath = path.join(directory, 'asset.txt')
  await writeFile(filePath, contents)

  return {
    route: '/asset.txt',
    path: filePath,
    contentType: 'text/plain;charset=utf-8',
    size: Buffer.byteLength(contents),
    hash: Bun.hash(contents).toString(16),
    immutable,
  }
}
