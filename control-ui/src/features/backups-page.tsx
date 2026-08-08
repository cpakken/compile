import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArchiveIcon, PlayIcon } from 'lucide-react'
import { toast } from 'sonner'
import { QueryError } from '@/components/query-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { controlApi } from '@/lib/control-api'
import { formatBytes, formatDateTime } from '@/lib/format'

export function BackupsPage() {
  const queryClient = useQueryClient()
  const backups = useQuery({
    queryKey: ['backups'],
    queryFn: controlApi.backups,
    refetchInterval: 5_000,
  })
  const runBackup = useMutation({
    mutationFn: controlApi.runBackup,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['backups'] }),
        queryClient.invalidateQueries({ queryKey: ['status'] }),
      ])
      toast.success('Backup completed')
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  })

  if (backups.isPending) return <Skeleton className="h-72" />
  if (backups.isError) return <QueryError error={backups.error} />
  const data = backups.data

  return (
    <div className="flex flex-col gap-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle>Data snapshots</CardTitle>
          <CardDescription className="font-mono">{data.destination ?? 'Not configured'}</CardDescription>
          <CardAction>
            <Button
              disabled={!data.enabled || data.running || runBackup.isPending}
              onClick={() => runBackup.mutate()}
            >
              <PlayIcon data-icon="inline-start" />
              {data.running || runBackup.isPending ? 'Running…' : 'Run backup'}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Badge variant={data.enabled ? 'secondary' : 'outline'}>
            {data.enabled ? 'Enabled' : 'Disabled'}
          </Badge>
          {data.intervalMinutes ? (
            <Badge variant="outline">Every {data.intervalMinutes} minutes</Badge>
          ) : null}
          {data.retain ? <Badge variant="outline">Keep {data.retain}</Badge> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Backup history</CardTitle>
          <CardDescription>
            Restore remains an offline executable command so application data is never replaced while open.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {data.runs.length === 0 ? (
            <Empty className="min-h-48">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ArchiveIcon />
                </EmptyMedia>
                <EmptyTitle>No backups yet</EmptyTitle>
                <EmptyDescription>Run the first verified snapshot from this panel.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-(--card-spacing)">Started</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Backup</TableHead>
                  <TableHead className="pr-(--card-spacing) text-right">Size</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell className="pl-(--card-spacing)">{formatDateTime(run.startedAt)}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          run.status === 'succeeded'
                            ? 'secondary'
                            : run.status === 'failed'
                              ? 'destructive'
                              : 'outline'
                        }
                      >
                        {run.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-80 truncate font-mono text-xs">
                      {run.error ?? run.backupId ?? 'In progress'}
                    </TableCell>
                    <TableCell className="pr-(--card-spacing) text-right font-mono text-xs">
                      {formatBytes(run.size)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
