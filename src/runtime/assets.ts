import { readFileSync } from 'node:fs'
import path from 'node:path'

export interface EmbeddedAsset {
  route: string
  path: string
  contentType: string
  size: number
  hash: string
  immutable: boolean
}

interface EmbeddedAssetManifestEntry extends Omit<EmbeddedAsset, 'path'> {
  file: string
}

const ONE_HOUR_SECONDS = 60 * 60
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60

// Manifest keys are always forward-slash relative paths; splitting before path.join yields native
// separators on both POSIX (/$bunfs/root) and Windows (B:\~BUN\root).
export function loadEmbeddedAssets(directory: string): EmbeddedAsset[] {
  const manifest = JSON.parse(
    readFileSync(path.join(directory, 'manifest.json'), 'utf8')
  ) as EmbeddedAssetManifestEntry[]

  return manifest.map(({ file, ...asset }) => ({
    ...asset,
    path: path.join(directory, 'files', ...file.split('/')),
  }))
}

export function createAssetResponse(asset: EmbeddedAsset, request: Request): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    })
  }

  const etag = `W/"${asset.hash}"`
  const headers = createAssetHeaders(asset, etag)

  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers,
    })
  }

  return new Response(request.method === 'HEAD' ? null : Bun.file(asset.path), { headers })
}

function createAssetHeaders(asset: EmbeddedAsset, etag: string): Headers {
  return new Headers({
    'Cache-Control': asset.immutable
      ? `public, max-age=${String(ONE_YEAR_SECONDS)}, immutable`
      : `public, max-age=${String(ONE_HOUR_SECONDS)}`,
    'Content-Length': String(asset.size),
    'Content-Type': asset.contentType,
    ETag: etag,
  })
}
