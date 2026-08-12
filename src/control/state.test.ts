import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AccessChangedReason } from './contracts'
import { ControlState } from './state'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

describe('ControlState', () => {
  test('persists authorization, access decisions, and backup history', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'bun-single-compile-control-'))
    temporaryDirectories.push(root)
    const databasePath = path.join(root, 'control.sqlite')
    const accessEvents: AccessChangedReason[] = []
    const state = new ControlState(databasePath, {
      onAccessChanged: (reason) => accessEvents.push(reason),
    })

    const token = state.getOrCreateAdminToken()
    const firstRequest = state.requestAccess('192.0.2.10', 'Tablet', null)
    const updatedRequest = state.requestAccess('192.0.2.10', 'Loading tablet', 'Operations')
    expect(updatedRequest.id).toBe(firstRequest.id)
    expect(state.getAccessCounts()).toEqual({ allowed: 0, denied: 0, pending: 1 })

    const rule = state.approveRequest(firstRequest.id)
    expect(rule).toMatchObject({ address: '192.0.2.10', effect: 'allow' })
    expect(state.getAddressRuleEffect('192.0.2.10')).toBe('allow')
    expect(state.getAccessCounts()).toEqual({ allowed: 1, denied: 0, pending: 0 })

    expect(state.setRuleEffect(rule.id, 'deny').effect).toBe('deny')
    expect(state.getAddressRuleEffect('192.0.2.10')).toBe('deny')
    expect(state.getAccessCounts()).toEqual({ allowed: 0, denied: 1, pending: 0 })

    const runId = state.startBackupRun()
    state.finishBackupRun(runId, {
      status: 'succeeded',
      backupId: 'example-backup',
      size: 42,
    })
    expect(state.listBackupRuns(1)[0]).toMatchObject({
      id: runId,
      status: 'succeeded',
      backupId: 'example-backup',
      size: 42,
    })

    state.removeRule(rule.id)
    expect(state.getAddressRuleEffect('192.0.2.10')).toBeUndefined()

    const deniedRequest = state.requestAccess('192.0.2.11', 'Kiosk', null)
    expect(state.denyRequest(deniedRequest.id).effect).toBe('deny')
    expect(state.getAddressRuleEffect('192.0.2.11')).toBe('deny')
    expect(accessEvents).toEqual([
      'requested',
      'requested',
      'approved',
      'rule-changed',
      'rule-removed',
      'requested',
      'denied',
    ])
    state.close()

    const reopened = new ControlState(databasePath)
    expect(reopened.getOrCreateAdminToken()).toBe(token)
    reopened.close()
  })
})
