import os from 'node:os'

export function getLocalUrls(port: number, host: string): string[] {
  if (isWildcardHost(host)) return [toHttpUrl('localhost', port)]
  if (isLoopbackHost(host)) return [toHttpUrl(host, port)]
  return []
}

export function getNetworkUrls(port: number, host: string): string[] {
  if (isWildcardHost(host)) {
    return getLanIPv4Addresses().map((address) => toHttpUrl(address, port))
  }

  if (isLoopbackHost(host)) return []
  return [toHttpUrl(host, port)]
}

export function getNetworkUnavailableReason(host: string): string {
  if (isLoopbackHost(host)) return `disabled because HOST=${host} only binds loopback`
  return 'unavailable because no LAN IPv4 address was found'
}

function getLanIPv4Addresses(): string[] {
  const addresses = new Set<string>()

  for (const networks of Object.values(os.networkInterfaces())) {
    for (const network of networks ?? []) {
      if (network.family === 'IPv4' && !network.internal) {
        addresses.add(network.address)
      }
    }
  }

  return [...addresses]
}

function isWildcardHost(host: string): boolean {
  return host === '0.0.0.0' || host === '::'
}

function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

function toHttpUrl(host: string, port: number): string {
  return `http://${formatUrlHost(host)}:${String(port)}`
}

function formatUrlHost(host: string): string {
  if (host.includes(':') && !host.startsWith('[')) return `[${host}]`
  return host
}
