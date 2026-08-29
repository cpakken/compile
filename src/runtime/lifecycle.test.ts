import { describe, expect, test } from 'bun:test'
import type { RuntimeLifecycle } from './lifecycle'
import { prepareRuntimeLifecycle } from './lifecycle'

const backup = {
  kind: 'sqlite' as const,
  path: 'data/app.sqlite',
  destination: 'data/migration-backups',
}

describe('runtime lifecycle preparation', () => {
  test('verifies a current database and reports application health', async () => {
    const calls: string[] = []
    const lifecycle: RuntimeLifecycle = {
      migration: {
        backup,
        inspect() {
          calls.push('inspect')
          return { status: 'current' }
        },
        apply() {
          calls.push('apply')
        },
        verify() {
          calls.push('verify')
        },
      },
      checkHealth() {
        calls.push('health')
        return []
      },
    }

    expect(
      await prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle,
        reason: 'serve',
      })
    ).toBe('ready')
    expect(calls).toEqual(['inspect', 'verify', 'health'])
  })

  test('creates a snapshot before applying an accepted migration', async () => {
    const calls: string[] = []
    const lifecycle = pendingLifecycle(calls)

    expect(
      await prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle,
        reason: 'serve',
        interactive: true,
        confirmMigration: async () => {
          calls.push('confirm')
          return true
        },
        createSnapshot: async (options) => {
          calls.push(`snapshot:${options.source}`)
          return '/backup/app.sqlite'
        },
      })
    ).toBe('ready')
    expect(calls).toEqual([
      'inspect',
      'confirm',
      'snapshot:data/app.sqlite',
      'apply',
      'verify',
      'health',
    ])
  })

  test('leaves the database untouched when migration is declined', async () => {
    const calls: string[] = []

    expect(
      await prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle: pendingLifecycle(calls),
        reason: 'serve',
        interactive: true,
        confirmMigration: async () => {
          calls.push('confirm')
          return false
        },
      })
    ).toBe('cancelled')
    expect(calls).toEqual(['inspect', 'confirm'])
  })

  test('does not apply migrations when the snapshot fails', async () => {
    const calls: string[] = []
    await expect(
      prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle: pendingLifecycle(calls),
        reason: 'serve',
        interactive: true,
        confirmMigration: async () => true,
        createSnapshot: async () => {
          calls.push('snapshot')
          throw new Error('snapshot failed')
        },
      })
    ).rejects.toThrow('snapshot failed')
    expect(calls).toEqual(['inspect', 'snapshot'])
  })

  test('initializes an empty database without confirmation or a backup', async () => {
    const calls: string[] = []
    const lifecycle: RuntimeLifecycle = {
      migration: {
        backup,
        inspect() {
          calls.push('inspect')
          return { status: 'uninitialized', pending: ['0001_initial'] }
        },
        apply() {
          calls.push('apply')
        },
        verify() {
          calls.push('verify')
        },
      },
    }
    expect(
      await prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle,
        reason: 'serve',
        interactive: false,
      })
    ).toBe('ready')
    expect(calls).toEqual(['inspect', 'apply', 'verify'])
  })

  test('does not attempt an interactive migration without a terminal', async () => {
    const calls: string[] = []
    await expect(
      prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle: pendingLifecycle(calls),
        reason: 'serve',
        interactive: false,
      })
    ).rejects.toThrow('no interactive terminal')
    expect(calls).toEqual(['inspect'])
  })

  test('rejects incompatible migration history before modifying data', async () => {
    const lifecycle: RuntimeLifecycle = {
      migration: {
        backup,
        inspect: () => ({ status: 'incompatible', reason: 'database is newer' }),
        apply: () => {
          throw new Error('must not run')
        },
      },
    }
    await expect(
      prepareRuntimeLifecycle({
        applicationName: 'Example',
        lifecycle,
        reason: 'serve',
      })
    ).rejects.toThrow('database is newer')
  })
})

function pendingLifecycle(calls: string[]): RuntimeLifecycle {
  return {
    migration: {
      backup,
      inspect() {
        calls.push('inspect')
        return { status: 'pending', pending: ['0002_add_forecasts'] }
      },
      apply() {
        calls.push('apply')
      },
      verify() {
        calls.push('verify')
      },
    },
    checkHealth() {
      calls.push('health')
      return []
    },
  }
}
