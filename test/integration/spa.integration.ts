import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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

interface SpaVariant {
  label: string
  aot: boolean
  trim: boolean
}

const SPA_VARIANTS: readonly SpaVariant[] = [
  { label: 'JIT', aot: false, trim: false },
  { label: 'JIT + trim', aot: false, trim: true },
  { label: 'AOT', aot: true, trim: false },
  { label: 'AOT + trim', aot: true, trim: true },
]

for (const variant of SPA_VARIANTS) {
  describe(`SPA executable (${variant.label})`, () => {
    let projectDirectory: string
    let outputFile: string
    let serverProcess: Bun.Subprocess<'ignore', 'ignore', 'pipe'> | undefined
    let port: number

    beforeAll(async () => {
      projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-spa-'))
      const assetsDirectory = path.join(projectDirectory, 'public')
      await mkdir(path.join(assetsDirectory, 'assets'), { recursive: true })
      await writeFile(
        path.join(assetsDirectory, 'index.html'),
        '<!doctype html><title>Standalone SPA</title><script src="/assets/app-1Zyn-wFv.js"></script>'
      )
      await writeFile(
        path.join(assetsDirectory, 'assets', 'app-1Zyn-wFv.js'),
        'globalThis.appLoaded = true'
      )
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
            targets: [getHostCompileTarget()],
            aot: variant.aot,
            trim: variant.trim,
          },
          runtime: {
            name: 'Standalone SPA',
          },
        },
        projectDirectory
      )

      const [result] = await compileProject({ config })
      if (!result) throw new Error('SPA integration compile produced no executable.')
      expect(result.aot).toBe(variant.aot)
      expect(result.trim).toBe(variant.trim)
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

      await waitForServer(port, serverProcess, `SPA executable (${variant.label})`)
    }, 60_000)

    afterAll(async () => {
      serverProcess?.kill()
      await serverProcess?.exited
      await rm(projectDirectory, { recursive: true, force: true })
    })

    test('serves embedded assets and falls back to index.html without source files', async () => {
      const fallbackResponse = await fetch(`http://127.0.0.1:${String(port)}/client/route`)
      expect(fallbackResponse.status).toBe(200)
      expect(await fallbackResponse.text()).toContain('<title>Standalone SPA</title>')

      const assetResponse = await fetch(`http://127.0.0.1:${String(port)}/assets/app-1Zyn-wFv.js`)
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
}

describe('AOT target validation', () => {
  test('fails clearly when AOT is requested for a non-host target', async () => {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-aot-target-'))
    try {
      const foreignTarget =
        process.platform === 'win32' ? 'bun-darwin-arm64' : 'bun-windows-x64'
      const config = resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'public' },
          executable: { name: 'example', targets: [foreignTarget], aot: true },
          runtime: { name: 'Example' },
        },
        projectDirectory
      )

      await expect(compileProject({ config })).rejects.toThrow(
        `AOT compilation only supports the host platform (${getHostCompileTarget()}); cannot build ${foreignTarget}`
      )
    } finally {
      await rm(projectDirectory, { recursive: true, force: true })
    }
  })
})
