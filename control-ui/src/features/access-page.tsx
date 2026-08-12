import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BanIcon,
  CheckIcon,
  EllipsisIcon,
  RotateCcwIcon,
  UserRoundCheckIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import type { AccessRuleRecord } from '@bsc/control/contracts'
import { useLiveConnectionStatus } from '@/components/live-connection'
import { QueryError } from '@/components/query-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { accessModeDescription, accessModeLabel } from '@/lib/access-policy'
import { formatDateTime } from '@/lib/format'

export function AccessPage() {
  const queryClient = useQueryClient()
  const liveConnection = useLiveConnectionStatus()
  const access = useQuery({
    queryKey: ['access'],
    queryFn: controlApi.access,
    refetchInterval: liveConnection === 'live' ? false : 3_000,
  })
  const mutate = useMutation({
    mutationFn: async ({ action, id }: AccessMutation) => {
      if (action === 'approve') return controlApi.approveRequest(id)
      if (action === 'deny') return controlApi.denyRequest(id)
      if (action === 'allow') return controlApi.setRuleEffect(id, 'allow')
      if (action === 'block') return controlApi.setRuleEffect(id, 'deny')
      return controlApi.removeRule(id)
    },
    onSuccess: async (_, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['access'] }),
        queryClient.invalidateQueries({ queryKey: ['status'] }),
      ])
      toast.success(successMessageByAction[variables.action])
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  })

  if (access.isPending) return <Skeleton className="h-72" />
  if (access.isError) return <QueryError error={access.error} />
  const pendingRequests = access.data.requests.filter((request) => request.status === 'pending')

  return (
    <div className="flex flex-col gap-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle>Network policy</CardTitle>
          <CardDescription>{accessModeDescription(access.data.mode)}</CardDescription>
          <CardAction>
            <Badge variant={access.data.mode === 'off' ? 'outline' : 'secondary'}>
              {accessModeLabel(access.data.mode)}
            </Badge>
          </CardAction>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pending requests</CardTitle>
          <CardDescription>
            Approval grants every request originating from the displayed IP address.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {pendingRequests.length === 0 ? (
            <Empty className="min-h-40 border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UserRoundCheckIcon />
                </EmptyMedia>
                <EmptyTitle>No pending requests</EmptyTitle>
                <EmptyDescription>New network clients will appear here after requesting access.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-3">
              {pendingRequests.map((request) => (
                <div
                  key={request.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm">{request.label}</strong>
                      <Badge variant="outline" className="font-mono">
                        {request.address}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {request.reason || 'No reason provided'} · {formatDateTime(request.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      disabled={mutate.isPending}
                      onClick={() => mutate.mutate({ action: 'deny', id: request.id })}
                    >
                      <BanIcon data-icon="inline-start" />
                      Deny
                    </Button>
                    <Button
                      disabled={mutate.isPending}
                      onClick={() => mutate.mutate({ action: 'approve', id: request.id })}
                    >
                      <CheckIcon data-icon="inline-start" />
                      Approve
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Address overrides</CardTitle>
          <CardDescription>
            Explicit allow and block rules override the default network policy immediately.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-(--card-spacing)">Label</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>Rule</TableHead>
                <TableHead>Last seen</TableHead>
                <TableHead className="w-16 pr-(--card-spacing)"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {access.data.rules.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                    No explicit address rules have been created.
                  </TableCell>
                </TableRow>
              ) : (
                access.data.rules.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell className="pl-(--card-spacing) font-medium">{rule.label}</TableCell>
                    <TableCell className="font-mono text-xs">{rule.address}</TableCell>
                    <TableCell>
                      <Badge variant={rule.effect === 'allow' ? 'secondary' : 'destructive'}>
                        {rule.effect === 'allow' ? 'Allowed' : 'Blocked'}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatDateTime(rule.lastSeenAt)}</TableCell>
                    <TableCell className="pr-(--card-spacing)">
                      <RuleActions
                        rule={rule}
                        disabled={mutate.isPending}
                        onAction={(action) => mutate.mutate({ action, id: rule.id })}
                      />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

type AccessMutation = {
  action: 'approve' | 'deny' | 'allow' | 'block' | 'reset'
  id: string
}

const successMessageByAction: Record<AccessMutation['action'], string> = {
  approve: 'Access granted',
  deny: 'Request denied and address blocked',
  allow: 'Address allowed',
  block: 'Address blocked',
  reset: 'Address returned to the default policy',
}

function RuleActions({
  rule,
  disabled,
  onAction,
}: {
  rule: AccessRuleRecord
  disabled: boolean
  onAction: (action: Extract<AccessMutation['action'], 'allow' | 'block' | 'reset'>) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label={`Manage ${rule.label}`} />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Address rule</DropdownMenuLabel>
          <DropdownMenuItem
            disabled={disabled || rule.effect === 'allow'}
            onClick={() => onAction('allow')}
          >
            <CheckIcon />
            Allow
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={disabled || rule.effect === 'deny'}
            onClick={() => onAction('block')}
          >
            <BanIcon />
            Block
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={disabled} onClick={() => onAction('reset')}>
            <RotateCcwIcon />
            Use default policy
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
