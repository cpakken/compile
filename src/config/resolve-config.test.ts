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
})
