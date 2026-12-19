import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { compileProject } from '../../src/compiler'
import { resolveCompileConfig } from '../../src/config'
import {
  getDistinctPorts,
  getHostCompileTarget,
  signExecutableForCurrentPlatform,
  waitForServer,
} from './support'

interface FetchVariant {
  label: string
  aot: boolean
}

const FETCH_VARIANTS: readonly FetchVariant[] = [
  { label: 'JIT', aot: false },
  { label: 'AOT', aot: true },
]

for (const variant of FETCH_VARIANTS) {
  describe(`fetch executable lifecycle (${variant.label})`, () => {
    let projectDirectory: string
    let serverProcess: Bun.Subprocess<'ignore', 'ignore', 'pipe'> | undefined
    let port: number

    beforeAll(async () => {
      projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-fetch-'))
      const entryFile = path.join(projectDirectory, 'server.js')
      const assetsDirectory = path.join(projectDirectory, 'assets')
      const clientAssetsDirectory = path.join(projectDirectory, 'public')
      const workerFile = path.join(assetsDirectory, 'worker.js')
      const workerClientFile = path.join(assetsDirectory, 'worker-client.js')
      const workerManifestFile = path.join(projectDirectory, 'bun-workers.json')
      await mkdir(assetsDirectory)
      await mkdir(clientAssetsDirectory)
      await writeFile(path.join(clientAssetsDirectory, 'app-AbCd-123.js'), 'export const ok = 1')
      await writeFile(
        workerFile,
        `self.onmessage = (event) => postMessage(event.data.toUpperCase())\n`
      )
      await writeFile(
        workerClientFile,
        `export function createWorker() {
  return new Worker(new URL('./worker.js', import.meta.url))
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
    const pathname = new URL(request.url).pathname
    if (pathname === '/client-ip') {
      return new Response(request.headers.get('x-forwarded-for') ?? 'missing')
    }
    if (pathname === '/env') {
      return new Response(process.env.BSC_TEST_SECRET ?? 'missing')
    }
    if (pathname === '/worker') {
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
            assets: 'public',
            workers: 'bun-workers.json',
          },
          executable: {
            name: 'standalone-fetch',
            outputDirectory: 'dist',
            targets: [getHostCompileTarget()],
            aot: variant.aot,
            autoloadDotenv: true,
          },
          runtime: { name: 'Standalone Fetch' },
        },
        projectDirectory
      )
      const [result] = await compileProject({ config })
      if (!result) throw new Error('Fetch integration compile produced no executable.')
      signExecutableForCurrentPlatform(result.outputFile)
      await Promise.all([
        rm(entryFile),
        rm(assetsDirectory, { recursive: true }),
        rm(clientAssetsDirectory, { recursive: true }),
        rm(workerManifestFile),
      ])
      await writeFile(path.join(projectDirectory, '.env'), 'BSC_TEST_SECRET=loaded-from-dotenv\n')

      const [selectedPort] = await getDistinctPorts(1)
      if (!selectedPort) throw new Error('Unable to select a test port.')
      port = selectedPort
      serverProcess = Bun.spawn([result.outputFile], {
        cwd: projectDirectory,
        env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
        stdout: 'ignore',
        stderr: 'pipe',
      })
      await waitForServer(port, serverProcess, `fetch executable (${variant.label})`)
    }, 60_000)

    afterAll(async () => {
      serverProcess?.kill()
      await serverProcess?.exited
      await rm(projectDirectory, { recursive: true, force: true })
    })

    test('loads the bundled target and runs lifecycle hooks before serving', async () => {
      const response = await fetch(`http://127.0.0.1:${String(port)}/anything`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('fetch application')
      expect(await readFile(path.join(projectDirectory, 'lifecycle.log'), 'utf8')).toBe(
        'inspect\nverify\nhealth\n'
      )
    })

    test('serves embedded static assets without source files', async () => {
      const response = await fetch(`http://127.0.0.1:${String(port)}/app-AbCd-123.js`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('immutable')
      expect(await response.text()).toBe('export const ok = 1')
    })

    test('autoloads .env when configured explicitly', async () => {
      const response = await fetch(`http://127.0.0.1:${String(port)}/env`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('loaded-from-dotenv')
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
}

describe('AOT build diagnostics', () => {
  test('fails an AOT build and removes the output when a worker cannot be resolved statically', async () => {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-aot-warn-'))
    try {
      const entryFile = path.join(projectDirectory, 'server.js')
      await writeFile(
        entryFile,
        `export default {
  fetch(request) {
    new Worker(new URL(request.url).searchParams.get('worker') ?? '')
    return new Response('ok')
  },
}
`
      )
      const config = resolveCompileConfig(
        {
          application: { kind: 'fetch', entry: 'server.js' },
          executable: {
            name: 'broken-worker',
            outputDirectory: 'dist',
            targets: [getHostCompileTarget()],
            aot: true,
          },
          runtime: { name: 'Broken Worker' },
        },
        projectDirectory
      )

      const warnings: string[] = []
      await expect(
        compileProject({ config, onWarning: (message) => warnings.push(message) })
      ).rejects.toThrow('TS100082')
      expect(warnings.some((warning) => warning.includes('TS100082'))).toBeTrue()
      expect(
        await Bun.file(path.join(projectDirectory, 'dist', 'broken-worker')).exists()
      ).toBeFalse()
    } finally {
      await rm(projectDirectory, { recursive: true, force: true })
    }
  }, 60_000)
})
