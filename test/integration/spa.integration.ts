import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { compileProject } from '../../src/compiler'
import { resolveCompileConfig } from '../../src/config'
import {
  getCurrentCompileTarget,
  getDistinctPorts,
  signExecutableForCurrentPlatform,
  waitForServer,
} from './support'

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
  const [selectedPort] = await getDistinctPorts(1)
  if (!selectedPort) throw new Error('Unable to select a test port.')
  port = selectedPort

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
  signExecutableForCurrentPlatform(outputFile)
  await rm(assetsDirectory, { recursive: true, force: true })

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

  await waitForServer(port, serverProcess, 'SPA executable')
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

  test('accepts runtime commands after the embedded entry argument', () => {
    const result = Bun.spawnSync([outputFile, '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString()).toContain('Start the application')
  })
})
