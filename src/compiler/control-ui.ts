import path from 'node:path'
import { build } from 'vite'
import type { DiscoveredAsset } from './discover-assets'
import { discoverAssets } from './discover-assets'

const CONTROL_UI_DIRECTORY = path.resolve(import.meta.dir, '../../control-ui')

export async function buildControlUi(outputDirectory: string): Promise<DiscoveredAsset[]> {
  await build({
    root: CONTROL_UI_DIRECTORY,
    configFile: path.join(CONTROL_UI_DIRECTORY, 'vite.config.ts'),
    logLevel: 'error',
    build: {
      outDir: outputDirectory,
      emptyOutDir: true,
    },
  })

  return discoverAssets({
    directory: outputDirectory,
    routePrefix: '/',
    include: ['**/*'],
    exclude: [],
    immutable: 'hashed',
  })
}
