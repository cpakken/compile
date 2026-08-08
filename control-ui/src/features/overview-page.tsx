import { useQuery } from '@tanstack/react-query'
import { DatabaseBackupIcon, ExternalLinkIcon, ShieldCheckIcon, WifiIcon } from 'lucide-react'
import { QueryError, PageSkeleton } from '@/components/query-state'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { controlApi } from '@/lib/control-api'
import { accessModeLabel } from '@/lib/access-policy'
import { formatDateTime } from '@/lib/format'

export function OverviewPage() {
  const status = useQuery({
    queryKey: ['status'],
    queryFn: controlApi.status,
    refetchInterval: 5_000,
  })

  if (status.isPending) return <PageSkeleton />
  if (status.isError) return <QueryError error={status.error} />

  const data = status.data
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{data.applicationName}</h2>
        <p className="text-xs text-muted-foreground">
          Runtime health, network access, and data protection.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Application</CardTitle>
            <CardDescription>Public network listener</CardDescription>
            <CardAction>
              <WifiIcon className="text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Badge variant="secondary">Running</Badge>
            <a
              href={data.publicUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 truncate font-mono text-xs hover:underline"
            >
              {data.publicUrl}
              <ExternalLinkIcon />
            </a>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>Access control</CardTitle>
            <CardDescription>{accessModeLabel(data.accessMode)}</CardDescription>
            <CardAction>
              <ShieldCheckIcon className="text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="flex items-end justify-between gap-3">
            <Metric label="Allowed" value={data.allowedAddressCount} />
            <Metric label="Blocked" value={data.deniedAddressCount} />
            <Metric label="Pending" value={data.pendingRequestCount} />
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>Backups</CardTitle>
            <CardDescription>
              {data.backupIntervalMinutes
                ? `Every ${String(data.backupIntervalMinutes)} minutes`
                : 'Manual snapshots'}
            </CardDescription>
            <CardAction>
              <DatabaseBackupIcon className="text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Badge variant={data.backupEnabled ? 'secondary' : 'outline'}>
              {data.backupRunning ? 'Running now' : data.backupEnabled ? 'Ready' : 'Disabled'}
            </Badge>
            <span className="text-xs text-muted-foreground">
              Latest run: {formatDateTime(data.lastBackup?.startedAt ?? null)}
            </span>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1">
      <strong className="font-mono text-2xl font-medium tabular-nums">{value}</strong>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  )
}
