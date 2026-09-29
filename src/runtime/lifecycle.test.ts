import { describe, expect, test } from 'bun:test'
import type { RuntimeLifecycle } from './lifecycle'
import { prepareRuntimeLifecycle, readRuntimeLifecycle } from './lifecycle'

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

  test('restores the snapshot when an accepted migration fails', async () => {
    const calls: string[] = []
    const lifecycle = pendingLifecycle(calls)
    lifecycle.migration!.apply = () => {
      calls.push('apply')
      throw new Error('no such column')
    }

    const failure = await prepareFailingMigration(lifecycle, calls)

    expect(failure.message).toContain('restored from the pre-migration backup and is unchanged')
    expect(failure.message).toContain('/retained/app.sqlite')
    expect((failure.cause as Error).message).toBe('no such column')
    expect(calls).toEqual([
      'inspect',
      'snapshot',
      'apply',
      'close',
      'restore:/backup/app.sqlite->data/app.sqlite',
    ])
  })

  test('restores the snapshot when verification fails after migrating', async () => {
    const calls: string[] = []
    const lifecycle = pendingLifecycle(calls)
    lifecycle.migration!.verify = () => {
      calls.push('verify')
      throw new Error('foreign key violations')
    }

    const failure = await prepareFailingMigration(lifecycle, calls)

    expect(failure.message).toContain('restored from the pre-migration backup')
    expect(calls).toEqual([
      'inspect',
      'snapshot',
      'apply',
      'verify',
      'close',
      'restore:/backup/app.sqlite->data/app.sqlite',
    ])
  })

  test('explains the manual restore when the automatic restore fails', async () => {
    const calls: string[] = []
    const lifecycle = pendingLifecycle(calls)
    lifecycle.migration!.apply = () => {
      throw new Error('no such column')
    }

    const failure = await prepareFailingMigration(lifecycle, calls, () => {
      throw new Error('file is locked')
    })

    expect(failure).toBeInstanceOf(AggregateError)
    expect(failure.message).toContain(
      'replace data/app.sqlite with the backup /backup/app.sqlite'
    )
    expect((failure as AggregateError).errors.map((error: Error) => error.message)).toEqual([
      'no such column',
      'file is locked',
    ])
  })

  test('does not restore when verification fails without a migration', async () => {
    const calls: string[] = []
    const lifecycle: RuntimeLifecycle = {
      migration: {
        backup,
        inspect: () => ({ status: 'current' }),
        apply() {},
        verify() {
          throw new Error('quick_check failed')
        },
      },
      close() {
        calls.push('close')
      },
    }

    await expect(
      prepareRuntimeLifecycle({ applicationName: 'Example', lifecycle, reason: 'serve' })
    ).rejects.toThrow('quick_check failed')
    expect(calls).toEqual([])
  })

  test('closes the application once', async () => {
    let closed = 0
    const lifecycle = readRuntimeLifecycle({ close: () => void closed++ })!

    await lifecycle.close?.()
    await lifecycle.close?.()

    expect(closed).toBe(1)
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

async function prepareFailingMigration(
  lifecycle: RuntimeLifecycle,
  calls: string[],
  restore: () => string | Promise<string> = () => '/retained/app.sqlite'
): Promise<Error> {
  lifecycle.close = () => {
    calls.push('close')
  }
  try {
    await prepareRuntimeLifecycle({
      applicationName: 'Example',
      lifecycle,
      reason: 'serve',
      interactive: true,
      confirmMigration: async () => true,
      createSnapshot: async () => {
        calls.push('snapshot')
        return '/backup/app.sqlite'
      },
      restoreSnapshot: async (options) => {
        calls.push(`restore:${options.snapshot}->${options.target}`)
        return restore()
      },
    })
  } catch (error) {
    return error as Error
  }
  throw new Error('Expected the migration to fail.')
}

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
