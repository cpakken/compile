import { stat, statfs } from 'node:fs/promises'
import {
  availableParallelism,
  cpus,
  freemem,
  totalmem,
  uptime as hostUptime,
} from 'node:os'
import path from 'node:path'
import type {
  ControlEventHub,
  DiskUsage,
  MetricsHistoryPoint,
  MetricsSample,
  ResourcesResponse,
} from '../control'
import type { RequestMetrics } from './request-metrics'

const SAMPLE_INTERVAL_MILLISECONDS = 1_000
const DISK_SAMPLE_INTERVAL_MILLISECONDS = 30_000
const HISTORY_CAPACITY = 15 * 60

export interface MonitoredDiskPath {
  label: string
  path: string
}

export interface ResourceMonitorOptions {
  requestMetrics: RequestMetrics
  events: ControlEventHub
  diskPaths: readonly MonitoredDiskPath[]
}

export class ResourceMonitor {
  readonly #requestMetrics: RequestMetrics
  readonly #events: ControlEventHub
  readonly #diskPaths: readonly MonitoredDiskPath[]
  readonly #history: MetricsHistoryPoint[] = []
  #current: MetricsSample | undefined
  #disks: DiskUsage[] = []
  #lastDiskSampleAt = 0
  #previousCpuUsage = process.cpuUsage()
  #previousCpuSampleTime = performance.now()
  #previousHostCpuTimes = readHostCpuTimes()
  #timer: ReturnType<typeof setTimeout> | undefined
  #running = false

  constructor(options: ResourceMonitorOptions) {
    this.#requestMetrics = options.requestMetrics
    this.#events = options.events
    this.#diskPaths = options.diskPaths
  }

  async start(): Promise<void> {
    if (this.#running) return
    this.#running = true
    await this.#collectAndPublish()
    this.#scheduleNext()
  }

  stop(): void {
    this.#running = false
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = undefined
  }

  snapshot(): ResourcesResponse {
    if (!this.#current) throw new Error('Resource monitoring has not started.')
    return {
      intervalMilliseconds: SAMPLE_INTERVAL_MILLISECONDS,
      historyCapacity: HISTORY_CAPACITY,
      current: this.#current,
      history: [...this.#history],
    }
  }

  #scheduleNext(): void {
    if (!this.#running) return
    this.#timer = setTimeout(() => {
      void this.#collectAndPublish()
        .catch(() => undefined)
        .finally(() => this.#scheduleNext())
    }, SAMPLE_INTERVAL_MILLISECONDS)
  }

  async #collectAndPublish(): Promise<void> {
    const sampledAt = Date.now()
    const sampleTime = performance.now()
    const warnings: string[] = []

    if (sampledAt - this.#lastDiskSampleAt >= DISK_SAMPLE_INTERVAL_MILLISECONDS) {
      try {
        this.#disks = await collectDiskUsage(this.#diskPaths)
        this.#lastDiskSampleAt = sampledAt
      } catch (error) {
        warnings.push(toWarning('Disk usage', error))
      }
    }

    const cpuUsage = process.cpuUsage(this.#previousCpuUsage)
    const elapsedMicroseconds = (sampleTime - this.#previousCpuSampleTime) * 1_000
    const applicationCpuPercent = clampPercent(
      elapsedMicroseconds > 0
        ? ((cpuUsage.user + cpuUsage.system) / elapsedMicroseconds / availableParallelism()) * 100
        : 0
    )
    this.#previousCpuUsage = process.cpuUsage()
    this.#previousCpuSampleTime = sampleTime

    const hostCpuTimes = readHostCpuTimes()
    const hostCpuTotalDelta = hostCpuTimes.total - this.#previousHostCpuTimes.total
    const hostCpuIdleDelta = hostCpuTimes.idle - this.#previousHostCpuTimes.idle
    const hostCpuPercent =
      hostCpuTotalDelta > 0
        ? clampPercent(((hostCpuTotalDelta - hostCpuIdleDelta) / hostCpuTotalDelta) * 100)
        : 0
    this.#previousHostCpuTimes = hostCpuTimes

    const requestSample = this.#requestMetrics.sample(sampleTime)
    const hostMemoryTotalBytes = totalmem()
    const hostMemoryFreeBytes = freemem()
    const sample: MetricsSample = {
      sampledAt,
      application: {
        uptimeSeconds: process.uptime(),
        cpuPercent: applicationCpuPercent,
        memoryBytes: process.memoryUsage.rss(),
        ...requestSample,
      },
      host: {
        uptimeSeconds: readHostUptime(),
        cpuPercent: hostCpuPercent,
        memoryUsedBytes: Math.max(0, hostMemoryTotalBytes - hostMemoryFreeBytes),
        memoryTotalBytes: hostMemoryTotalBytes,
      },
      disks: this.#disks,
      warnings,
    }

    this.#current = sample
    this.#history.push(toHistoryPoint(sample))
    if (this.#history.length > HISTORY_CAPACITY) this.#history.shift()
    this.#events.publish({ type: 'metrics.sample', sample })
  }
}

interface HostCpuTimes {
  idle: number
  total: number
}

function readHostCpuTimes(): HostCpuTimes {
  let idle = 0
  let total = 0
  for (const cpu of cpus()) {
    idle += cpu.times.idle
    total += Object.values(cpu.times).reduce((sum, value) => sum + value, 0)
  }
  return { idle, total }
}

function readHostUptime(): number | null {
  const uptime = hostUptime()
  return uptime > 0 ? uptime : null
}

async function collectDiskUsage(paths: readonly MonitoredDiskPath[]): Promise<DiskUsage[]> {
  const disks: DiskUsage[] = []
  const volumeKeys = new Set<string>()

  for (const configuredPath of paths) {
    const existingPath = await findExistingPath(configuredPath.path)
    const pathStatus = await stat(existingPath)
    const status = await statfs(existingPath)
    const totalBytes = status.bsize * status.blocks
    const availableBytes = status.bsize * status.bavail
    const volumeKey = String(pathStatus.dev)
    if (volumeKeys.has(volumeKey)) continue
    volumeKeys.add(volumeKey)
    const usedBytes = Math.max(0, totalBytes - availableBytes)
    disks.push({
      label: configuredPath.label,
      path: configuredPath.path,
      usedBytes,
      availableBytes,
      totalBytes,
      usedPercent: totalBytes > 0 ? clampPercent((usedBytes / totalBytes) * 100) : 0,
    })
  }

  return disks
}

async function findExistingPath(value: string): Promise<string> {
  let candidate = path.resolve(value)
  while (!(await stat(candidate).catch(() => undefined))) {
    const parent = path.dirname(candidate)
    if (parent === candidate) return candidate
    candidate = parent
  }
  return candidate
}

function toHistoryPoint(sample: MetricsSample): MetricsHistoryPoint {
  return {
    sampledAt: sample.sampledAt,
    applicationCpuPercent: sample.application.cpuPercent,
    applicationMemoryBytes: sample.application.memoryBytes,
    requestsPerSecond: sample.application.requestsPerSecond,
    hostCpuPercent: sample.host.cpuPercent,
    hostMemoryUsedBytes: sample.host.memoryUsedBytes,
    hostMemoryTotalBytes: sample.host.memoryTotalBytes,
  }
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function toWarning(label: string, error: unknown): string {
  return `${label} is unavailable: ${error instanceof Error ? error.message : String(error)}`
}
