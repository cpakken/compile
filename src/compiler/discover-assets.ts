import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedAssetConfig } from '../config'

export interface DiscoveredAsset {
  absolutePath: string
  relativePath: string
  route: string
  contentType: string
  size: number
  hash: string
  immutable: boolean
}

// Match 8-char base64url/hex hashes (which may include `-` and `_`) while requiring an uppercase
// letter or digit so descriptive lowercase suffixes such as "on-light" or "settings" stay non-immutable.
const HASHED_FILENAME_PATTERN = /-(?=[A-Za-z0-9_-]*[A-Z0-9])[A-Za-z0-9_-]{8}(?=\.[^.]+$)/

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.avif': 'image/avif',
  '.css': 'text/css;charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html;charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'application/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.map': 'application/json;charset=utf-8',
  '.mjs': 'application/javascript;charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml;charset=utf-8',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain;charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json;charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

export function toAssetRoute(routePrefix: string, relativePath: string): string {
  const prefix = routePrefix.replace(/^\/+|\/+$/g, '')
  const assetPath = relativePath.replace(/^\/+/, '')
  return `/${[prefix, assetPath].filter(Boolean).join('/')}`
}

export async function discoverAssets(config: ResolvedAssetConfig): Promise<DiscoveredAsset[]> {
  const directoryStat = await stat(config.directory).catch(() => undefined)
  if (!directoryStat?.isDirectory()) {
    throw new Error(`Asset directory does not exist: ${config.directory}`)
  }

  const relativePaths = new Set<string>()
  for (const includePattern of config.include) {
    const glob = new Bun.Glob(includePattern)
    for await (const match of glob.scan({ cwd: config.directory })) {
      const relativePath = match.replaceAll('\\', '/')
      if (!isExcluded(relativePath, config.exclude)) {
        relativePaths.add(relativePath)
      }
    }
  }

  const sortedPaths = [...relativePaths].sort((a, b) => a.localeCompare(b))
  const discovered = await Promise.all(
    sortedPaths.map(async (relativePath): Promise<DiscoveredAsset | undefined> => {
      const absolutePath = path.join(config.directory, ...relativePath.split('/'))
      const fileStat = await stat(absolutePath)
      if (!fileStat.isFile()) return undefined

      const file = Bun.file(absolutePath)
      const hash = Bun.hash(await file.arrayBuffer()).toString(16)

      return {
        absolutePath,
        relativePath,
        route: toAssetRoute(config.routePrefix, relativePath),
        contentType: file.type || getContentType(absolutePath),
        size: fileStat.size,
        hash,
        immutable:
          typeof config.immutable === 'boolean'
            ? config.immutable
            : HASHED_FILENAME_PATTERN.test(path.basename(relativePath)),
      }
    })
  )

  return discovered.filter((asset): asset is DiscoveredAsset => asset !== undefined)
}

function isExcluded(relativePath: string, excludePatterns: readonly string[]): boolean {
  return excludePatterns.some((pattern) => new Bun.Glob(pattern).match(relativePath))
}

function getContentType(filePath: string): string {
  return CONTENT_TYPE_BY_EXTENSION[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}
