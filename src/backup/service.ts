import type { ResolvedBackupConfig } from '../config'
import type { ControlState } from '../control'
import type { ApplicationGate } from '../runtime/application-gate'
import { BackupManager } from './backup-manager'
import type { BackupSummary } from './manifest'

export class BackupService {
  readonly manager: BackupManager
  readonly #state: ControlState
  readonly #gate: ApplicationGate
  readonly #config: ResolvedBackupConfig
  #running = false
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    applicationName: string,
    config: ResolvedBackupConfig,
    state: ControlState,
    gate: ApplicationGate
  ) {
    this.manager = new BackupManager(applicationName, config)
    this.#config = config
    this.#state = state
    this.#gate = gate
  }

  get running(): boolean {
    return this.#running
  }

  async run(): Promise<BackupSummary> {
    if (this.#running) throw new Error('A backup is already running.')
    this.#running = true
    const runId = this.#state.startBackupRun()

    try {
      const result = await this.#gate.withQuiescence(() => this.manager.create())
      this.#state.finishBackupRun(runId, {
        status: 'succeeded',
        backupId: result.id,
        size: result.size,
      })
      return result
    } catch (error) {
      this.#state.finishBackupRun(runId, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    } finally {
      this.#running = false
    }
  }

  startScheduler(onError: (error: unknown) => void): void {
    if (!this.#config.intervalMinutes) return
    const interval = this.#config.intervalMinutes * 60_000
    const lastSuccessful = this.#state
      .listBackupRuns()
      .find((run) => run.status === 'succeeded')
    const elapsed = lastSuccessful ? Date.now() - lastSuccessful.startedAt : interval
    const initialDelay = Math.max(0, interval - elapsed)

    const scheduleNext = () => {
      this.#timer = setTimeout(() => {
        void this.run().catch(onError).finally(scheduleNext)
      }, interval)
    }

    this.#timer = setTimeout(() => {
      void this.run().catch(onError).finally(scheduleNext)
    }, initialDelay)
  }

  stopScheduler(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = undefined
  }
}
