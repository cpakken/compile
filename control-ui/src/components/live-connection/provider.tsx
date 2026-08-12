import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  ControlServerEvent,
  MetricsHistoryPoint,
  MetricsSample,
  ResourcesResponse,
} from '@bsc/control/contracts'
import { controlApi, createLiveSocketUrl } from '@/lib/control-api'

export type LiveConnectionStatus = 'connecting' | 'live' | 'offline'

const LiveConnectionContext = createContext<LiveConnectionStatus>('connecting')

export function LiveConnectionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<LiveConnectionStatus>('connecting')

  useEffect(() => {
    let disposed = false
    let attempt = 0
    let socket: WebSocket | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const scheduleReconnect = () => {
      if (disposed || retryTimer) return
      setStatus('offline')
      const delay = Math.min(15_000, 500 * 2 ** attempt) + Math.random() * 250
      attempt += 1
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        void connect()
      }, delay)
    }

    const connect = async () => {
      if (disposed) return
      setStatus('connecting')

      try {
        const { ticket, url } = await controlApi.liveTicket()
        if (disposed) return
        socket = new WebSocket(createLiveSocketUrl(url, ticket))
        socket.addEventListener('open', () => {
          attempt = 0
          setStatus('live')
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: ['access'] }),
            queryClient.invalidateQueries({ queryKey: ['resources'] }),
            queryClient.invalidateQueries({ queryKey: ['status'] }),
          ])
        })
        socket.addEventListener('message', (message) => {
          attempt = 0
          setStatus('live')
          const event = parseControlEvent(message.data)
          if (!event) return
          if (event.type === 'access.changed') {
            void Promise.all([
              queryClient.invalidateQueries({ queryKey: ['access'] }),
              queryClient.invalidateQueries({ queryKey: ['status'] }),
            ])
          }
          if (event.type === 'metrics.sample') {
            updateResourceCache(queryClient, event.sample)
          }
        })
        socket.addEventListener('close', scheduleReconnect)
        socket.addEventListener('error', () => socket?.close())
      } catch {
        scheduleReconnect()
      }
    }

    void connect()
    return () => {
      disposed = true
      if (retryTimer) clearTimeout(retryTimer)
      socket?.close(1000, 'Admin UI closed')
    }
  }, [queryClient])

  const value = useMemo(() => status, [status])
  return (
    <LiveConnectionContext.Provider value={value}>
      {children}
    </LiveConnectionContext.Provider>
  )
}

export function useLiveConnectionStatus(): LiveConnectionStatus {
  return useContext(LiveConnectionContext)
}

function parseControlEvent(value: unknown): ControlServerEvent | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed) || typeof parsed.type !== 'string') return undefined
    if (
      parsed.type !== 'connected' &&
      parsed.type !== 'access.changed' &&
      parsed.type !== 'metrics.sample'
    ) {
      return undefined
    }
    return parsed as ControlServerEvent
  } catch {
    return undefined
  }
}

function updateResourceCache(
  queryClient: QueryClient,
  sample: MetricsSample
): void {
  queryClient.setQueryData<ResourcesResponse>(['resources'], (previous) => {
    if (!previous) return previous
    const historyPoint = toHistoryPoint(sample)
    const history =
      previous.history.at(-1)?.sampledAt === sample.sampledAt
        ? previous.history
        : [...previous.history, historyPoint].slice(-previous.historyCapacity)
    return { ...previous, current: sample, history }
  })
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
