export type AccessControlMode = 'off' | 'allow-by-default' | 'deny-by-default'
export type AccessRequestStatus = 'pending' | 'approved' | 'denied'
export type AccessRuleEffect = 'allow' | 'deny'

export interface AccessRequestRecord {
  id: string
  address: string
  label: string
  reason: string | null
  status: AccessRequestStatus
  createdAt: number
  decidedAt: number | null
}

export interface AccessRuleRecord {
  id: string
  address: string
  label: string
  effect: AccessRuleEffect
  createdAt: number
  lastSeenAt: number | null
}

export interface BackupRunRecord {
  id: string
  backupId: string | null
  startedAt: number
  completedAt: number | null
  status: 'running' | 'succeeded' | 'failed'
  size: number | null
  error: string | null
}

export interface RuntimeStatusResponse {
  applicationName: string
  publicUrl: string
  controlUrl: string
  accessMode: AccessControlMode
  allowedAddressCount: number
  deniedAddressCount: number
  pendingRequestCount: number
  backupEnabled: boolean
  backupRunning: boolean
  backupIntervalMinutes: number | null
  backupRetention: number | null
  lastBackup: BackupRunRecord | null
}

export interface AccessResponse {
  mode: AccessControlMode
  requests: AccessRequestRecord[]
  rules: AccessRuleRecord[]
}

export interface BackupsResponse {
  enabled: boolean
  running: boolean
  destination: string | null
  intervalMinutes: number | null
  retain: number | null
  runs: BackupRunRecord[]
}

export type AccessChangedReason =
  | 'requested'
  | 'approved'
  | 'denied'
  | 'rule-changed'
  | 'rule-removed'

export interface DiskUsage {
  label: string
  path: string
  usedBytes: number
  availableBytes: number
  totalBytes: number
  usedPercent: number
}

export interface MetricsSample {
  sampledAt: number
  application: {
    uptimeSeconds: number
    cpuPercent: number
    memoryBytes: number
    requestsTotal: number
    requestsPerSecond: number
  }
  host: {
    uptimeSeconds: number | null
    cpuPercent: number | null
    memoryUsedBytes: number | null
    memoryTotalBytes: number | null
  }
  disks: DiskUsage[]
  warnings: string[]
}

export interface MetricsHistoryPoint {
  sampledAt: number
  applicationCpuPercent: number
  applicationMemoryBytes: number
  requestsPerSecond: number
  hostCpuPercent: number | null
  hostMemoryUsedBytes: number | null
  hostMemoryTotalBytes: number | null
}

export interface ResourcesResponse {
  intervalMilliseconds: number
  historyCapacity: number
  current: MetricsSample
  history: MetricsHistoryPoint[]
}

export interface LiveTicketResponse {
  ticket: string
  expiresAt: number
  url: string
}

export type ControlServerEvent =
  | {
      type: 'connected'
      serverTime: number
    }
  | {
      type: 'access.changed'
      reason: AccessChangedReason
    }
  | {
      type: 'metrics.sample'
      sample: MetricsSample
    }

export interface ApiErrorResponse {
  error: string
}
