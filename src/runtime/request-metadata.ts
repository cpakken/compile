const CLIENT_IP_HEADER = 'x-forwarded-for'

// Replace spoofable forwarding headers with the direct peer address observed by Bun's listener.
export function withClientAddress(request: Request, address: string | undefined): Request {
  const forwardedRequest = new Request(request)

  if (address) forwardedRequest.headers.set(CLIENT_IP_HEADER, address)
  else forwardedRequest.headers.delete(CLIENT_IP_HEADER)

  return forwardedRequest
}

export function normalizeClientAddress(address: string | undefined): string | undefined {
  if (!address) return undefined
  return address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
}
