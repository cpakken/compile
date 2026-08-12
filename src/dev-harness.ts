import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'vite'
import { ControlState } from './control'
import type { EmbeddedAsset } from './runtime/assets'
import { startRuntime } from './runtime/start-with-control'

const projectDirectory = path.resolve(import.meta.dir, '..')
const controlUiDirectory = path.join(projectDirectory, 'control-ui')
const stateDirectory = path.join(projectDirectory, '.bun-single-compile', 'dev')
const controlPort = 3401
const controlUiPort = 5173
const controlOrigin = `http://127.0.0.1:${String(controlPort)}`
const controlUiOrigin = `http://127.0.0.1:${String(controlUiPort)}`
// Vite checks font file paths after Bun resolves package symlinks into its global cache.
const controlUiFontDirectories = [
  '@fontsource-variable/geist/package.json',
  '@fontsource-variable/jetbrains-mono/package.json',
].map((specifier) => path.dirname(Bun.resolveSync(specifier, controlUiDirectory)))

await mkdir(stateDirectory, { recursive: true })

const state = new ControlState(path.join(stateDirectory, 'control.sqlite'))
const adminToken = state.getOrCreateAdminToken()
const access = state.listAccess()
if (access.requests.length === 0 && access.rules.length === 0) {
  state.requestAccess('192.0.2.10', 'Example network device', 'Development harness request')
}
state.close()

const controlAsset = await createDevelopmentControlAsset(adminToken)

await startRuntime({
  application: {
    kind: 'fetch',
    load: async () => ({
      default: () =>
        new Response('Hello world from bun-single-compile\n', {
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }),
    }),
  },
  assets: [],
  controlAssets: [controlAsset],
  config: {
    name: 'bun-single-compile development harness',
    host: '0.0.0.0',
    port: 3300,
    fallbackPorts: { start: 3300, end: 3399 },
  },
  control: {
    port: controlPort,
    stateDirectory,
    access: { mode: 'deny-by-default' },
  },
  controlAllowedOrigins: [controlUiOrigin],
})

if (process.exitCode) process.exit(process.exitCode)

const vite = await createServer({
  root: controlUiDirectory,
  configFile: path.join(controlUiDirectory, 'vite.config.ts'),
  server: {
    host: '127.0.0.1',
    port: controlUiPort,
    strictPort: true,
    fs: {
      allow: [projectDirectory, ...controlUiFontDirectories],
    },
    proxy: {
      '/api': {
        target: controlOrigin,
        changeOrigin: true,
      },
    },
  },
})
await vite.listen()
vite.printUrls()
console.log(`  Control UI: ${controlUiOrigin}/#token=${adminToken}`)

async function createDevelopmentControlAsset(adminToken: string): Promise<EmbeddedAsset> {
  const indexPath = path.join(stateDirectory, 'control-index.html')
  const controlUiUrl = `${controlUiOrigin}/#token=${adminToken}`
  const document = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="refresh" content="0; url=${controlUiUrl}" />
    <title>Opening development control UI</title>
  </head>
  <body><a href="${controlUiUrl}">Open the development control UI</a></body>
</html>`
  await Bun.write(indexPath, document)
  const indexStat = await stat(indexPath)

  return {
    route: '/index.html',
    path: indexPath,
    contentType: 'text/html; charset=utf-8',
    size: indexStat.size,
    hash: new Bun.CryptoHasher('sha256').update(document).digest('hex'),
    immutable: false,
  }
}
