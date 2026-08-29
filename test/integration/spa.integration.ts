import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { compileProject } from '../../src/compiler'
import { resolveCompileConfig } from '../../src/config'
import type { ControlServerEvent, LiveTicketResponse, ResourcesResponse } from '../../src/control'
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
let controlPort: number
let offlineBackupOutput: string
let adminToken: string

beforeAll(async () => {
  projectDirectory = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-spa-'))
  const assetsDirectory = path.join(projectDirectory, 'public')
  const dataDirectory = path.join(projectDirectory, 'data')
  const documentsDirectory = path.join(dataDirectory, 'documents')
  await mkdir(assetsDirectory)
  await mkdir(documentsDirectory, { recursive: true })
  await writeFile(
    path.join(assetsDirectory, 'index.html'),
    '<!doctype html><title>Standalone SPA</title><script src="/app-AbCd1234.js"></script>'
  )
  await writeFile(path.join(assetsDirectory, 'app-AbCd1234.js'), 'globalThis.appLoaded = true')
  await writeFile(path.join(documentsDirectory, 'document.txt'), 'standalone data')
  const database = new Database(path.join(dataDirectory, 'app.sqlite'), { create: true })
  database.exec('CREATE TABLE state (value TEXT NOT NULL); INSERT INTO state VALUES (\'ready\')')
  database.close()
  const [selectedControlPort, selectedPublicPort] = await getDistinctPorts(2)
  if (!selectedControlPort || !selectedPublicPort) throw new Error('Unable to select test ports.')
  controlPort = selectedControlPort
  port = selectedPublicPort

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
      control: {
        port: controlPort,
        backup: {
          destination: 'backups',
          resources: [
            { id: 'database', kind: 'sqlite', path: 'data/app.sqlite' },
            { id: 'documents', kind: 'directory', path: 'data/documents' },
          ],
        },
      },
    },
    projectDirectory
  )

  const [result] = await compileProject({ config })
  if (!result) throw new Error('SPA integration compile produced no executable.')
  outputFile = result.outputFile
  signExecutableForCurrentPlatform(outputFile)
  await rm(assetsDirectory, { recursive: true, force: true })

  const backupProcess = Bun.spawnSync([outputFile, 'backup', 'create'], {
    cwd: projectDirectory,
  })
  if (backupProcess.exitCode !== 0) {
    throw new Error(
      `Offline backup command failed with exit ${String(backupProcess.exitCode)}: ` +
        backupProcess.stderr.toString()
    )
  }
  offlineBackupOutput = backupProcess.stdout.toString()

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
  await waitForServer(controlPort, serverProcess, 'SPA control server')
  const controlDatabase = new Database(
    path.join(projectDirectory, '.bun-single-compile', 'control.sqlite')
  )
  const tokenRow = controlDatabase
    .query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'admin_token'")
    .get()
  controlDatabase.close()
  if (!tokenRow) throw new Error('SPA control server did not create an admin token.')
  adminToken = tokenRow.value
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

  test('serves the embedded local control app and protects its API', async () => {
    const controlResponse = await fetch(`http://127.0.0.1:${String(controlPort)}/`)
    expect(controlResponse.status).toBe(200)
    expect(controlResponse.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(await controlResponse.text()).toContain('<title>Runtime Control</title>')

    const apiResponse = await fetch(`http://127.0.0.1:${String(controlPort)}/api/status`)
    expect(apiResponse.status).toBe(401)
  })

  test('serves authenticated resource metrics over REST and WebSocket', async () => {
    await fetch(`http://127.0.0.1:${String(port)}/metrics-test`)
    await Bun.sleep(1_100)

    const resourcesResponse = await fetch(
      `http://127.0.0.1:${String(controlPort)}/api/resources`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    )
    expect(resourcesResponse.status).toBe(200)
    const resources = (await resourcesResponse.json()) as ResourcesResponse
    expect(resources.current.application.requestsTotal).toBeGreaterThan(0)
    expect(resources.current.application.requestsPerSecond).toBeGreaterThanOrEqual(0)
    expect(resources.current.disks.length).toBeGreaterThan(0)

    const ticketResponse = await fetch(
      `http://127.0.0.1:${String(controlPort)}/api/live-ticket`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    )
    expect(ticketResponse.status).toBe(201)
    const liveTicket = (await ticketResponse.json()) as LiveTicketResponse
    const socketUrl = new URL(liveTicket.url)
    socketUrl.searchParams.set('ticket', liveTicket.ticket)
    const socket = new WebSocket(socketUrl)
    const event = await waitForWebSocketEvent(socket)
    socket.close()
    expect(event.type).toBe('connected')
  })

  test('accepts standalone runtime commands after the embedded entry argument', () => {
    expect(offlineBackupOutput).toContain('Created backup standalone-spa-')
    const result = Bun.spawnSync([outputFile, '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString()).toContain('executable backup restore <id>')
  })
})

function waitForWebSocketEvent(socket: WebSocket): Promise<ControlServerEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Timed out waiting for the control WebSocket.')),
      2_000
    )
    socket.addEventListener(
      'message',
      (message) => {
        clearTimeout(timeout)
        resolve(JSON.parse(String(message.data)) as ControlServerEvent)
      },
      { once: true }
    )
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timeout)
        reject(new Error('The control WebSocket failed.'))
      },
      { once: true }
    )
  })
}
