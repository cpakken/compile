export const BACKUP_FORMAT_VERSION = 1

export interface BackupFileManifest {
  path: string
  size: number
  sha256: string
}

export interface BackupResourceManifest {
  id: string
  kind: 'sqlite' | 'directory' | 'file'
  backupPath: string
  files: BackupFileManifest[]
}

export interface BackupManifest {
  formatVersion: typeof BACKUP_FORMAT_VERSION
  id: string
  applicationName: string
  createdAt: string
  completedAt: string
  resources: BackupResourceManifest[]
}

export interface BackupSummary {
  id: string
  createdAt: string
  completedAt: string
  size: number
}
