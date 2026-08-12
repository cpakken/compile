import { useQuery } from '@tanstack/react-query'
import {
  ActivityIcon,
  ClockIcon,
  CpuIcon,
  HardDriveIcon,
  MemoryStickIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import { useLiveConnectionStatus } from '@/components/live-connection'
import { PageSkeleton, QueryError } from '@/components/query-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { Progress, ProgressLabel, ProgressValue } from '@/components/ui/progress'
import { controlApi } from '@/lib/control-api'
import { formatBytes, formatDuration, formatPercent } from '@/lib/format'

const requestChartConfig = {
  requestsPerSecond: {
    label: 'Requests / s',
    color: 'var(--chart-1)',
  },
} satisfies ChartConfig

const cpuChartConfig = {
  applicationCpuPercent: {
    label: 'Application',
    color: 'var(--chart-1)',
  },
  hostCpuPercent: {
    label: 'Host',
    color: 'var(--chart-2)',
  },
} satisfies ChartConfig

export function ResourcesPage() {
  const liveConnection = useLiveConnectionStatus()
  const resources = useQuery({
    queryKey: ['resources'],
    queryFn: controlApi.resources,
    refetchInterval: liveConnection === 'live' ? false : 5_000,
  })

  if (resources.isPending) return <PageSkeleton />
  if (resources.isError) return <QueryError error={resources.error} />

  const { current, history } = resources.data
  const hostMemoryPercent = percent(current.host.memoryUsedBytes, current.host.memoryTotalBytes)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Runtime resources</h2>
          <p className="text-xs text-muted-foreground">
            Live application traffic and host resource utilization.
          </p>
        </div>
        <Badge variant={liveConnection === 'live' ? 'secondary' : 'outline'}>
          {liveConnection === 'live' ? 'Live updates' : 'Polling fallback'}
        </Badge>
      </div>

      {current.warnings.length > 0 ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Some resource metrics are unavailable</AlertTitle>
          <AlertDescription>{current.warnings.join(' ')}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          title="Total requests"
          description="Since this runtime started"
          value={current.application.requestsTotal.toLocaleString()}
          icon={ActivityIcon}
        />
        <SummaryCard
          title="Requests / s"
          description="Latest one-second interval"
          value={formatRate(current.application.requestsPerSecond)}
          icon={ActivityIcon}
        />
        <SummaryCard
          title="Application uptime"
          description="Current executable"
          value={formatDuration(current.application.uptimeSeconds)}
          icon={ClockIcon}
        />
        <SummaryCard
          title="Host uptime"
          description="Operating system"
          value={
            current.host.uptimeSeconds === null
              ? '—'
              : formatDuration(current.host.uptimeSeconds)
          }
          icon={ClockIcon}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Request rate</CardTitle>
            <CardDescription>Requests handled per second over the last 15 minutes.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={requestChartConfig} className="h-56 w-full aspect-auto">
              <AreaChart accessibilityLayer data={history}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="sampledAt"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                  tickFormatter={formatChartTime}
                />
                <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                <ChartTooltip
                  content={<ChartTooltipContent labelFormatter={formatTooltipTime} />}
                />
                <Area
                  dataKey="requestsPerSecond"
                  type="monotone"
                  fill="var(--color-requestsPerSecond)"
                  fillOpacity={0.16}
                  stroke="var(--color-requestsPerSecond)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>CPU utilization</CardTitle>
            <CardDescription>Application share and total host utilization.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={cpuChartConfig} className="h-56 w-full aspect-auto">
              <LineChart accessibilityLayer data={history}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="sampledAt"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                  tickFormatter={formatChartTime}
                />
                <YAxis
                  domain={[0, 100]}
                  tickLine={false}
                  axisLine={false}
                  width={36}
                  tickFormatter={(value: number) => `${String(value)}%`}
                />
                <ChartTooltip
                  content={<ChartTooltipContent labelFormatter={formatTooltipTime} />}
                />
                <ChartLegend content={<ChartLegendContent />} />
                <Line
                  dataKey="applicationCpuPercent"
                  type="monotone"
                  stroke="var(--color-applicationCpuPercent)"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  dataKey="hostCpuPercent"
                  type="monotone"
                  stroke="var(--color-hostCpuPercent)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Compute and memory</CardTitle>
            <CardDescription>Current application and host utilization.</CardDescription>
            <CardAction>
              <CpuIcon className="text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <Progress value={current.application.cpuPercent}>
              <ProgressLabel>Application CPU</ProgressLabel>
              <ProgressValue>
                {() => formatPercent(current.application.cpuPercent)}
              </ProgressValue>
            </Progress>
            <Progress value={current.host.cpuPercent ?? 0}>
              <ProgressLabel>Host CPU</ProgressLabel>
              <ProgressValue>{() => formatPercent(current.host.cpuPercent)}</ProgressValue>
            </Progress>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <MemoryStickIcon /> Application memory
              </span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {formatBytes(current.application.memoryBytes)}
              </span>
            </div>
            <Progress value={hostMemoryPercent ?? 0}>
              <ProgressLabel>Host memory</ProgressLabel>
              <ProgressValue>
                {() =>
                  `${formatBytes(current.host.memoryUsedBytes)} / ${formatBytes(current.host.memoryTotalBytes)}`
                }
              </ProgressValue>
            </Progress>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Disk capacity</CardTitle>
            <CardDescription>Volumes containing runtime data and backups.</CardDescription>
            <CardAction>
              <HardDriveIcon className="text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {current.disks.map((disk) => (
              <Progress key={`${disk.label}:${disk.path}`} value={disk.usedPercent}>
                <ProgressLabel>{disk.label}</ProgressLabel>
                <ProgressValue>
                  {() => `${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
                </ProgressValue>
              </Progress>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function SummaryCard({
  title,
  description,
  value,
  icon: Icon,
}: {
  title: string
  description: string
  value: string
  icon: typeof ActivityIcon
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction>
          <Icon className="text-muted-foreground" />
        </CardAction>
      </CardHeader>
      <CardContent>
        <strong className="font-mono text-2xl font-medium tracking-tight tabular-nums">
          {value}
        </strong>
      </CardContent>
    </Card>
  )
}

function percent(used: number | null, total: number | null): number | null {
  return used !== null && total !== null && total > 0 ? (used / total) * 100 : null
}

function formatRate(value: number): string {
  return value < 10 ? value.toFixed(1) : value.toFixed(0)
}

function formatChartTime(value: number): string {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatTooltipTime(value: unknown): string {
  return typeof value === 'number'
    ? new Date(value).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : String(value)
}
