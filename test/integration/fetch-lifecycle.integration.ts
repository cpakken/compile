import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
let serverProcess: Bun.Subprocess<'ignore', 'ignore', 'pipe'> | undefined
let port: number
let helpOutput: string

beforeAll(async () => {
  projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-fetch-'))
  const entryFile = path.join(projectDirectory, 'server.js')
  const assetsDirectory = path.join(projectDirectory, 'assets')
  const workerFile = path.join(assetsDirectory, 'worker.js')
  const workerClientFile = path.join(assetsDirectory, 'worker-client.js')
  const workerManifestFile = path.join(projectDirectory, 'bun-workers.json')
  await mkdir(assetsDirectory)
  await writeFile(workerFile, `self.onmessage = (event) => postMessage(event.data.toUpperCase())\n`)
  await writeFile(
    workerClientFile,
    `export function createWorker() {
  return new Worker(new URL('worker.js', import.meta.url))
}
`
  )
  await writeFile(
    workerManifestFile,
    JSON.stringify({ version: 1, workers: { echo: 'assets/worker.js' } })
  )
  await writeFile(
    entryFile,
    `import { appendFileSync } from 'node:fs'
import { createWorker } from './assets/worker-client.js'
export const runtimeLifecycle = {
  migration: {
    backup: { kind: 'sqlite', path: 'data/app.sqlite', destination: 'migration-backups' },
    inspect() { appendFileSync('lifecycle.log', 'inspect\\n'); return { status: 'current' } },
    apply() { appendFileSync('lifecycle.log', 'apply\\n') },
    verify() { appendFileSync('lifecycle.log', 'verify\\n') },
  },
  checkHealth() { appendFileSync('lifecycle.log', 'health\\n'); return [] },
}
export default {
  async fetch(request) {
    if (new URL(request.url).pathname === '/client-ip') {
      return new Response(request.headers.get('x-forwarded-for') ?? 'missing')
    }
    if (new URL(request.url).pathname === '/worker') {
      const worker = createWorker()
      const message = await new Promise((resolve, reject) => {
        worker.onmessage = (event) => resolve(event.data)
        worker.onerror = reject
        worker.postMessage('embedded worker')
      })
      worker.terminate()
      return new Response(message)
    }
    return new Response('fetch application')
  },
}
`
  )

  const config = resolveCompileConfig(
    {
      application: {
        kind: 'fetch',
        entry: 'server.js',
        workers: 'bun-workers.json',
      },
      executable: {
        name: 'standalone-fetch',
        outputDirectory: 'dist',
        targets: [getCurrentCompileTarget()],
      },
      runtime: { name: 'Standalone Fetch' },
      control: false,
    },
    projectDirectory
  )
  const [result] = await compileProject({ config })
  if (!result) throw new Error('Fetch integration compile produced no executable.')
  signExecutableForCurrentPlatform(result.outputFile)
  await Promise.all([
    rm(entryFile),
    rm(assetsDirectory, { recursive: true }),
    rm(workerManifestFile),
  ])

  const helpProcess = Bun.spawnSync([result.outputFile, '--help'])
  if (helpProcess.exitCode !== 0) {
    throw new Error(`Standalone executable help failed: ${helpProcess.stderr.toString()}`)
  }
  helpOutput = helpProcess.stdout.toString()

  const [selectedPort] = await getDistinctPorts(1)
  if (!selectedPort) throw new Error('Unable to select a test port.')
  port = selectedPort
  serverProcess = Bun.spawn([result.outputFile], {
    cwd: projectDirectory,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdout: 'ignore',
    stderr: 'pipe',
  })
  await waitForServer(port, serverProcess, 'fetch executable')
}, 30_000)

afterAll(async () => {
  serverProcess?.kill()
  await serverProcess?.exited
  await rm(projectDirectory, { recursive: true, force: true })
})

describe('fetch executable lifecycle', () => {
  test('loads the bundled target and runs lifecycle hooks before serving', async () => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/anything`)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('fetch application')
    expect(await readFile(path.join(projectDirectory, 'lifecycle.log'), 'utf8')).toBe(
      'inspect\nverify\nhealth\n'
    )
  })

  test('does not expose or initialize control-plane features', async () => {
    expect(helpOutput).not.toContain('backup')
    expect(await Bun.file(path.join(projectDirectory, '.bun-single-compile', 'control.sqlite')).exists()).toBeFalse()
  })

  test('overwrites forwarded client IP headers with the socket address', async () => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/client-ip`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('127.0.0.1')
  })

  test('runs embedded workers without their source files', async () => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/worker`)

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('EMBEDDED WORKER')
  })
})
