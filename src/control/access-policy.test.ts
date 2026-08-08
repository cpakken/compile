import { describe, expect, test } from 'bun:test'
import { isAddressAllowedByPolicy } from './access-policy'

describe('isAddressAllowedByPolicy', () => {
  test.each([
    ['off', undefined, true],
    ['off', 'allow', true],
    ['off', 'deny', true],
    ['allow-by-default', undefined, true],
    ['allow-by-default', 'allow', true],
    ['allow-by-default', 'deny', false],
    ['deny-by-default', undefined, false],
    ['deny-by-default', 'allow', true],
    ['deny-by-default', 'deny', false],
  ] as const)('%s with %s rule returns %s', (mode, effect, expected) => {
    expect(isAddressAllowedByPolicy(mode, effect)).toBe(expected)
  })
})
