import type { AccessControlMode, AccessRuleEffect } from './contracts'

export function isAddressAllowedByPolicy(
  mode: AccessControlMode,
  ruleEffect: AccessRuleEffect | undefined
): boolean {
  if (mode === 'off') return true
  if (ruleEffect !== undefined) return ruleEffect === 'allow'
  return mode === 'allow-by-default'
}
