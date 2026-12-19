import { describe, expect, test } from 'bun:test'
import { getExecutableFileName, getHostCompileTarget, isHostCompileTarget } from './targets'

describe('targets', () => {
  test('keeps release and debug output names separate across platforms', () => {
    expect(getExecutableFileName('example', 'bun-darwin-arm64')).toBe('example')
    expect(getExecutableFileName('example', 'bun-darwin-arm64', true)).toBe('example.debug')
    expect(getExecutableFileName('example', 'bun-windows-x64')).toBe('example.exe')
    expect(getExecutableFileName('example', 'bun-windows-x64', true)).toBe('example.debug.exe')
    expect(getExecutableFileName('example.exe', 'bun-windows-x64', true)).toBe('example.debug.exe')
  })

  test('resolves host compile targets for supported platforms and architectures', () => {
    expect(getHostCompileTarget('darwin', 'arm64')).toBe('bun-darwin-arm64')
    expect(getHostCompileTarget('linux', 'x64')).toBe('bun-linux-x64')
    expect(getHostCompileTarget('win32', 'x64')).toBe('bun-windows-x64')
    expect(() => getHostCompileTarget('darwin', 'ia32')).toThrow('not supported')
    expect(() => getHostCompileTarget('freebsd', 'x64')).toThrow('not supported')
  })

  test('matches host targets and SIMD variants without accepting cross-platform or musl targets', () => {
    expect(isHostCompileTarget('bun-darwin-arm64', 'bun-darwin-arm64')).toBeTrue()
    expect(isHostCompileTarget('bun-windows-x64', 'bun-darwin-arm64')).toBeFalse()
    expect(isHostCompileTarget('bun-windows-x64-baseline', 'bun-windows-x64')).toBeTrue()
    expect(isHostCompileTarget('bun-windows-x64-modern', 'bun-windows-x64')).toBeTrue()
    expect(isHostCompileTarget('bun-linux-x64-musl', 'bun-linux-x64')).toBeFalse()
  })
})
