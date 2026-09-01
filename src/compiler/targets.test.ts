import { describe, expect, test } from 'bun:test'
import { getExecutableFileName } from './targets'

describe('getExecutableFileName', () => {
  test('keeps release and debug output names separate across platforms', () => {
    expect(getExecutableFileName('example', 'bun-darwin-arm64')).toBe('example')
    expect(getExecutableFileName('example', 'bun-darwin-arm64', true)).toBe('example.debug')
    expect(getExecutableFileName('example', 'bun-windows-x64')).toBe('example.exe')
    expect(getExecutableFileName('example', 'bun-windows-x64', true)).toBe('example.debug.exe')
    expect(getExecutableFileName('example.exe', 'bun-windows-x64', true)).toBe(
      'example.debug.exe'
    )
  })
})
