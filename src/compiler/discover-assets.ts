import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedAssetConfig } from '../config'
import { toAssetRoute } from './asset-routes'

export interface DiscoveredAsset {
  absolutePath: string
  relativePath: string
  route: string
  contentType: string
  size: number
  hash: string
  immutable: boolean
}

// A hyphen inside the token makes descriptive suffixes such as "on-light" look hashed.
// Be conservative: an unrecognized build hash gets a short cache lifetime, not stale content.
const HASHED_FILENAME_PATTERN = /-[A-Za-z0-9_]{8}(?=\.[^.]+$)/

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

export async function discoverAssets(config: ResolvedAssetConfig): Promise<DiscoveredAsset[]> {
  const directoryStat = await stat(config.directory).catch(() => undefined)
  if (!directoryStat?.isDirectory()) {
    throw new Error(`Asset directory does not exist: ${config.directory}`)
  }

  const relativePaths = new Set<string>()
  for (const includePattern of config.include) {
    const glob = new Bun.Glob(includePattern)
    for await (const match of glob.scan({ cwd: config.directory })) {
      const relativePath = toPosixPath(match)
      if (!isExcluded(relativePath, config.exclude)) {
        relativePaths.add(relativePath)
      }
    }
  }

  const assets: DiscoveredAsset[] = []
  for (const relativePath of [...relativePaths].sort((a, b) => a.localeCompare(b))) {
    const absolutePath = path.join(config.directory, relativePath)
    const fileStat = await stat(absolutePath)
    if (!fileStat.isFile()) continue

    const file = Bun.file(absolutePath)
    const hash = Bun.hash(await file.arrayBuffer()).toString(16)

    assets.push({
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
    })
  }

  return assets
}

function isExcluded(relativePath: string, excludePatterns: readonly string[]): boolean {
  return excludePatterns.some((pattern) => new Bun.Glob(pattern).match(relativePath))
}

function toPosixPath(value: string): string {
  return value.split(path.win32.sep).join(path.posix.sep)
}

function getContentType(filePath: string): string {
  return CONTENT_TYPE_BY_EXTENSION[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}
