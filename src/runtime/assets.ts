export interface EmbeddedAsset {
  route: string
  path: string
  contentType: string
  size: number
  hash: string
  immutable: boolean
}

export type AssetRouteHandler = (request: Request) => Response

const ONE_HOUR_SECONDS = 60 * 60
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60

export function createAssetRoutes(
  assets: readonly EmbeddedAsset[]
): Record<string, AssetRouteHandler> {
  const routes: Record<string, AssetRouteHandler> = {}

  for (const asset of assets) {
    routes[asset.route] = (request) => createAssetResponse(asset, request)
  }

  return routes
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
