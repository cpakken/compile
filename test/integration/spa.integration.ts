import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import getPort from 'get-port'
import { compileProject } from '../../src/compiler'
import { resolveCompileConfig } from '../../src/config'

let projectDirectory: string
let outputFile: string
let serverProcess: Bun.Subprocess<'ignore', 'ignore', 'pipe'> | undefined
let port: number

beforeAll(async () => {
  projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-spa-'))
  const assetsDirectory = path.join(projectDirectory, 'public')
  await mkdir(assetsDirectory)
  await writeFile(
    path.join(assetsDirectory, 'index.html'),
    '<!doctype html><title>Standalone SPA</title><script src="/app-AbCd1234.js"></script>'
  )
  await writeFile(path.join(assetsDirectory, 'app-AbCd1234.js'), 'globalThis.appLoaded = true')

  const config = resolveCompileConfig(
    {
      application: {
        kind: 'spa',
        assets: 'public',
      },
      executable: {
        name: 'standalone-spa',
        outputDirectory: 'dist',
        targets: [getCurrentCompileTarget()],
      },
      runtime: {
        name: 'Standalone SPA',
      },
    },
    projectDirectory
  )

  const [result] = await compileProject({ config })
  if (!result) throw new Error('SPA integration compile produced no executable.')
  outputFile = result.outputFile
  await rm(assetsDirectory, { recursive: true, force: true })

  port = await getPort()
  serverProcess = Bun.spawn([outputFile], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
    },
    stdout: 'ignore',
    stderr: 'pipe',
  })

  await waitForServer(port, serverProcess)
}, 30_000)

afterAll(async () => {
  serverProcess?.kill()
  await serverProcess?.exited
  await rm(projectDirectory, { recursive: true, force: true })
})

describe('SPA executable', () => {
  test('serves embedded assets and falls back to index.html without source files', async () => {
    const fallbackResponse = await fetch(`http://127.0.0.1:${String(port)}/client/route`)
    expect(fallbackResponse.status).toBe(200)
    expect(await fallbackResponse.text()).toContain('<title>Standalone SPA</title>')

    const assetResponse = await fetch(`http://127.0.0.1:${String(port)}/app-AbCd1234.js`)
    expect(assetResponse.status).toBe(200)
    expect(assetResponse.headers.get('cache-control')).toContain('immutable')
    expect(await assetResponse.text()).toContain('appLoaded')
  })
})

function getCurrentCompileTarget(): Bun.Build.CompileTarget {
  if (process.arch !== 'arm64' && process.arch !== 'x64') {
    throw new Error(`Unsupported integration test architecture: ${process.arch}`)
  }

  switch (process.platform) {
    case 'darwin':
      return `bun-darwin-${process.arch}`
    case 'linux':
      return `bun-linux-${process.arch}`
    case 'win32':
      return `bun-windows-${process.arch}`
    default:
      throw new Error(`Unsupported integration test platform: ${process.platform}`)
  }
}

async function waitForServer(
  serverPort: number,
  process: Bun.Subprocess<'ignore', 'ignore', 'pipe'>
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:${String(serverPort)}/`, {
      signal: AbortSignal.timeout(100),
    }).catch(() => undefined)

    if (response?.ok) return
    if (process.exitCode !== null) {
      const errorOutput = await new Response(process.stderr).text()
      throw new Error(`SPA executable exited during startup: ${errorOutput}`)
    }

    await Bun.sleep(50)
  }

  throw new Error('Timed out waiting for the SPA executable to start.')
}
