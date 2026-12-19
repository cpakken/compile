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
    expect(config.executable).toEqual({
      name: 'example',
      outputDirectory: path.join(projectDirectory, 'dist/bin'),
      targets: ['bun-darwin-arm64'],
      aot: false,
      trim: false,
      windows: undefined,
      autoloadDotenv: false,
      autoloadBunfig: false,
      minify: false,
    })
    expect(config.runtime).toEqual({
      name: 'Example',
      host: '127.0.0.1',
      port: 3000,
      fallbackPorts: undefined,
    })
  })

  test('resolves AOT, trim, and Windows executable metadata without enabling hideConsole', () => {
    const config = resolveCompileConfig(
      {
        application: { kind: 'spa', assets: 'dist' },
        executable: {
          name: 'example',
          aot: true,
          trim: true,
          windows: {
            icon: 'assets/app.ico',
            title: 'Example App',
            publisher: 'Example Org',
            version: '1.2.3.0',
            description: 'Standalone executable',
            copyright: 'Copyright 2026',
          },
        },
        runtime: { name: 'Example' },
      },
      projectDirectory
    )

    expect(config.executable.aot).toBeTrue()
    expect(config.executable.trim).toBeTrue()
    expect(config.executable.windows).toEqual({
      icon: path.join(projectDirectory, 'assets/app.ico'),
      title: 'Example App',
      publisher: 'Example Org',
      version: '1.2.3.0',
      description: 'Standalone executable',
      copyright: 'Copyright 2026',
    })
    expect(config.executable.windows?.hideConsole).toBeUndefined()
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

  test('rejects invalid ports, executable paths, and malformed options', () => {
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

    expect(() =>
      resolveCompileConfig(
        {
          application: { kind: 'spa', assets: 'dist' },
          executable: { name: 'example', windows: { hideConsole: 'yes' } },
          runtime: { name: 'Example' },
        },
        projectDirectory
      )
    ).toThrow('executable.windows.hideConsole must be a boolean')
  })
})
