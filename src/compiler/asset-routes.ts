export function toAssetRoute(routePrefix: string, relativePath: string): string {
  const prefix = routePrefix.replace(/^\/+|\/+$/g, '')
  const assetPath = relativePath.replace(/^\/+/, '')
  return `/${[prefix, assetPath].filter(Boolean).join('/')}`
}
