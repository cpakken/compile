import type { AccessResponse } from '@bsc/control/contracts'

type AccessMode = AccessResponse['mode']

export function accessModeLabel(mode: AccessMode): string {
  if (mode === 'allow-by-default') return 'Allow by default'
  if (mode === 'deny-by-default') return 'Deny by default'
  return 'Policy disabled'
}

export function accessModeDescription(mode: AccessMode): string {
  if (mode === 'allow-by-default') {
    return 'Unknown network addresses are allowed unless an explicit block rule exists.'
  }
  if (mode === 'deny-by-default') {
    return 'Unknown network addresses must request approval before opening the application.'
  }
  return 'Address rules are retained but the public application currently allows every client.'
}
