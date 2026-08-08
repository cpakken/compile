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

export interface ApiErrorResponse {
  error: string
}
