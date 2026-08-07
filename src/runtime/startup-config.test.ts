import { describe, expect, test } from 'bun:test'
import { parseHost, parsePort } from './startup-config'

describe('runtime startup configuration', () => {
  test('uses configured defaults when environment overrides are absent', () => {
    expect(parseHost(undefined, '127.0.0.1')).toBe('127.0.0.1')
    expect(parsePort(undefined, 3000)).toBe(3000)
  })

  test('trims and validates environment overrides', () => {
    expect(parseHost(' 0.0.0.0 ', '127.0.0.1')).toBe('0.0.0.0')
    expect(parsePort('8080', 3000)).toBe(8080)
    expect(() => parseHost('  ', '127.0.0.1')).toThrow('HOST cannot be empty')
    expect(() => parsePort('0', 3000)).toThrow('Invalid PORT value')
  })
})
