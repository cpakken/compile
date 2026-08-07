import getPort, { portNumbers } from 'get-port'
import type { ResolvedRuntimeConfig } from '../config'

export function parseHost(value: string | undefined, defaultHost: string): string {
  if (value === undefined) return defaultHost

  const host = value.trim()
  if (host) return host
  throw new Error('HOST cannot be empty.')
}

export function parsePort(value: string | undefined, defaultPort: number): number {
  if (value === undefined) return defaultPort

  const port = Number(value)
  if (Number.isInteger(port) && port > 0 && port <= 65_535) return port

  throw new Error(`Invalid PORT value: ${value}. PORT must be a whole number from 1 to 65535.`)
}

export async function resolveServerPort(
  requestedPort: number,
  host: string,
  fallbackPorts: ResolvedRuntimeConfig['fallbackPorts']
): Promise<number> {
  const candidatePorts = getCandidatePorts(requestedPort, fallbackPorts)
  const port = await getPort({ host, port: candidatePorts })

  if (candidatePorts.includes(port)) return port

  throw new Error(
    `No available port found on ${host}. Tried ${formatPortCandidates(requestedPort, fallbackPorts)}.`
  )
}

function getCandidatePorts(
  requestedPort: number,
  fallbackPorts: ResolvedRuntimeConfig['fallbackPorts']
): number[] {
  const rangePorts = fallbackPorts
    ? Array.from(portNumbers(fallbackPorts.start, fallbackPorts.end))
    : []

  return Array.from(new Set([requestedPort, ...rangePorts]))
}

function formatPortCandidates(
  requestedPort: number,
  fallbackPorts: ResolvedRuntimeConfig['fallbackPorts']
): string {
  if (!fallbackPorts) return String(requestedPort)

  const range = `${String(fallbackPorts.start)}-${String(fallbackPorts.end)}`
  if (requestedPort >= fallbackPorts.start && requestedPort <= fallbackPorts.end) return range
  return `${String(requestedPort)} and ${range}`
}
