export type RuntimeMigrationState =
  | { status: 'current' }
  | { status: 'uninitialized'; pending: readonly string[] }
  | { status: 'pending'; pending: readonly string[] }
  | { status: 'incompatible'; reason: string }

export interface RuntimeMigrationBackup {
  kind: 'sqlite'
  path: string
  destination: string
}

export interface RuntimeMigration {
  inspect(): RuntimeMigrationState | Promise<RuntimeMigrationState>
  apply(): void | Promise<void>
  verify?(): void | Promise<void>
  backup: RuntimeMigrationBackup
}

export interface RuntimeDiagnostic {
  level: 'warning' | 'error'
  message: string
  details?: readonly string[]
}

export interface RuntimeLifecycle {
  migration?: RuntimeMigration
  checkHealth?(): readonly RuntimeDiagnostic[] | Promise<readonly RuntimeDiagnostic[]>
  close?(): void | Promise<void>
}
