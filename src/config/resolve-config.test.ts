import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { resolveCompileConfig } from './resolve-config'

const projectDirectory = '/tmp/example-project'

describe('resolveCompileConfig', () => {
  test('resolves a fetch application relative to its config directory', () => {
    const config = resolveCompileConfig(
      {
        application: {
          kind: 'fetch',
          entry: 'dist/server/server.js',
          assets: 'dist/client',
          workers: 'dist/server/bun-workers.json',
        },
        executable: {
          name: 'example',
          targets: ['bun-darwin-arm64'],
        },
        runtime: {
          name: 'Example',
        },
      },
      projectDirectory
    )

    expect(config.application).toEqual({
      kind: 'fetch',
      entry: path.join(projectDirectory, 'dist/server/server.js'),
      workers: path.join(projectDirectory, 'dist/server/bun-workers.json'),
      assets: {
        directory: path.join(projectDirectory, 'dist/client'),
        routePrefix: '/',
        include: ['**/*'],
        exclude: [],
        immutable: 'hashed',
      },
    })
    expect(config.executable.outputDirectory).toBe(path.join(projectDirectory, 'dist/bin'))
    expect(config.runtime).toEqual({
      name: 'Example',
      host: '127.0.0.1',
      port: 3000,
      fallbackPorts: undefined,
    })
  })

  test('normalizes an SPA fallback and route prefix', () => {
    const config = resolveCompileConfig(
      {
        application: {
          kind: 'spa',
          assets: {
            directory: 'dist',
            routePrefix: '/app/',
          },
          fallback: '/index.html',
        },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
      },
      projectDirectory
    )

    expect(config.application).toMatchObject({
      kind: 'spa',
      fallback: 'index.html',
      assets: { routePrefix: '/app' },
    })
  })

  test('rejects invalid ports and executable paths', () => {
    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: '../example' },
          runtime: { name: 'Example', port: 0 },
        },
        projectDirectory
      )
    ).toThrow('executable.name must be a file name')

    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: 'example' },
          runtime: { name: 'Example', port: 0 },
        },
        projectDirectory
      )
    ).toThrow('runtime.port must be a whole number')
  })

  test('rejects malformed target collections', () => {
    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: 'example', targets: 'bun-darwin-arm64' },
          runtime: { name: 'Example' },
        },
        projectDirectory
      )
    ).toThrow('executable.targets must be an array')
  })

  test('resolves local control, access, and declared backup resources', () => {
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: {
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

    expect(config.control).toEqual({
      port: 3101,
      stateDirectory: '.bun-single-compile',
      access: { mode: 'off' },
      backup: {
        destination: 'backups',
        intervalMinutes: undefined,
        retain: 30,
        resources: [
          { id: 'database', kind: 'sqlite', path: 'data/app.sqlite' },
          { id: 'documents', kind: 'directory', path: 'data/documents' },
        ],
      },
    })
  })

  test('resolves an explicitly disabled control plane', () => {
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: false,
      },
      projectDirectory
    )

    expect(config.control).toBeUndefined()
  })

  test('resolves and validates access policy modes', () => {
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: { name: 'example' },
        runtime: { name: 'Example' },
        control: { access: { mode: 'allow-by-default' } },
      },
      projectDirectory
    )
    expect(config.control?.access.mode).toBe('allow-by-default')

    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: 'example' },
          runtime: { name: 'Example' },
          control: { access: { mode: 'unknown' } },
        },
        projectDirectory
      )
    ).toThrow('control.access.mode must be')
  })

  test('rejects duplicate backup resource ids', () => {
    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: 'example' },
          runtime: { name: 'Example' },
          control: {
            backup: {
              destination: 'backups',
              resources: [
                { id: 'data', kind: 'sqlite', path: 'data/app.sqlite' },
                { id: 'data', kind: 'directory', path: 'data/documents' },
              ],
            },
          },
        },
        projectDirectory
      )
    ).toThrow('control.backup.resources contains a duplicate id: data')
  })
})
