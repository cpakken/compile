import { describe, expect, test } from 'bun:test'
import { normalizeClientAddress, withClientAddress } from './request-metadata'

describe('withClientAddress', () => {
  test('overwrites spoofable forwarding data while preserving the request', async () => {
    const request = new Request('http://localhost/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        'X-Forwarded-For': '203.0.113.10',
        'X-Request-ID': 'request-id',
      },
      body: 'request body',
    })

    const forwardedRequest = withClientAddress(request, '192.0.2.25')

    expect(forwardedRequest.method).toBe('POST')
    expect(forwardedRequest.headers.get('content-type')).toBe('text/plain')
    expect(forwardedRequest.headers.get('x-request-id')).toBe('request-id')
    expect(forwardedRequest.headers.get('x-forwarded-for')).toBe('192.0.2.25')
    expect(await forwardedRequest.text()).toBe('request body')
  })

  test('removes untrusted forwarding data when the socket address is unavailable', () => {
    const request = new Request('http://localhost', {
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    })

    expect(withClientAddress(request, undefined).headers.has('x-forwarded-for')).toBeFalse()
  })
})

describe('normalizeClientAddress', () => {
  test('preserves native addresses and unwraps IPv4-mapped IPv6', () => {
    expect(normalizeClientAddress('192.0.2.25')).toBe('192.0.2.25')
    expect(normalizeClientAddress('2001:db8::1')).toBe('2001:db8::1')
    expect(normalizeClientAddress('::ffff:192.0.2.25')).toBe('192.0.2.25')
  })
})
