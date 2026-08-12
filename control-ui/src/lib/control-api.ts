import type {
  AccessResponse,
  ApiErrorResponse,
  BackupsResponse,
  LiveTicketResponse,
  ResourcesResponse,
  RuntimeStatusResponse,
} from '@bsc/control/contracts'

const TOKEN_STORAGE_KEY = 'bun-single-compile:admin-token'

export function captureAdminToken(): void {
  const parameters = new URLSearchParams(window.location.hash.slice(1))
  const token = parameters.get('token')
  if (!token) return
  localStorage.setItem(TOKEN_STORAGE_KEY, token)
  history.replaceState(null, '', `${location.pathname}${location.search}`)
}

export function hasAdminToken(): boolean {
  return Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
}

export const controlApi = {
  status: () => request<RuntimeStatusResponse>('/api/status'),
  access: () => request<AccessResponse>('/api/access'),
  backups: () => request<BackupsResponse>('/api/backups'),
  resources: () => request<ResourcesResponse>('/api/resources'),
  liveTicket: () => request<LiveTicketResponse>('/api/live-ticket', { method: 'POST' }),
  approveRequest: (requestId: string) =>
    request(`/api/access/requests/${encodeURIComponent(requestId)}/approve`, { method: 'POST' }),
  denyRequest: (requestId: string) =>
    request(`/api/access/requests/${encodeURIComponent(requestId)}/deny`, { method: 'POST' }),
  setRuleEffect: (ruleId: string, effect: 'allow' | 'deny') =>
    request(`/api/access/rules/${encodeURIComponent(ruleId)}/${effect}`, { method: 'POST' }),
  removeRule: (ruleId: string) =>
    request(`/api/access/rules/${encodeURIComponent(ruleId)}`, { method: 'DELETE' }),
  runBackup: () => request('/api/backups/run', { method: 'POST' }),
}

export function createLiveSocketUrl(baseUrl: string, ticket: string): string {
  const url = new URL(baseUrl)
  url.searchParams.set('ticket', ticket)
  return url.href
}

async function request<T>(pathname: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY)
  if (!token) throw new ControlApiError('Administrator token is missing.', 401)

  const response = await fetch(pathname, {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...init?.headers,
    },
  })

  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as ApiErrorResponse | undefined
    throw new ControlApiError(body?.error ?? `Request failed with status ${String(response.status)}.`, response.status)
  }
  return (await response.json()) as T
}

export class ControlApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}
