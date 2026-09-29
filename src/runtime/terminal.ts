import pc from 'picocolors'
import qrcode from 'qrcode-terminal'
import { getLocalUrls, getNetworkUnavailableReason, getNetworkUrls } from './network'

const STARTUP_LABEL_WIDTH = 10

interface FatalErrorTerminal {
  platform: NodeJS.Platform
  input: {
    isTTY?: boolean
    once(event: 'data', listener: () => void): unknown
    pause(): unknown
    resume(): unknown
  }
  output: {
    isTTY?: boolean
    write(message: string): unknown
  }
}

export const log = {
  error: (message: string) => console.error(`${pc.red('[ERROR]')} ${message}`),
  info: (message: string) => console.log(`${pc.blue('[INFO]')} ${message}`),
  success: (message: string) => console.log(`${pc.green('[SUCCESS]')} ${message}`),
  warning: (message: string) => console.warn(`${pc.yellow('[WARNING]')} ${message}`),
}

/** Formats an error with the causes and grouped errors that explain it. */
export function formatError(error: unknown, options: { stack?: boolean } = {}): string {
  if (!(error instanceof Error)) return String(error)
  const lines = [options.stack ? (error.stack ?? error.message) : error.message]
  const causes = [
    ...(error instanceof AggregateError ? (error.errors as unknown[]) : []),
    ...(error.cause === undefined ? [] : [error.cause]),
  ]
  for (const cause of causes) {
    lines.push(`Caused by: ${formatError(cause, options)}`.replaceAll('\n', '\n  '))
  }
  return lines.join('\n')
}

/** Keeps an interactive Windows console visible long enough to read a fatal error. */
export async function waitForFatalErrorAcknowledgement(
  terminal: FatalErrorTerminal = {
    platform: process.platform,
    input: process.stdin,
    output: process.stderr,
  }
): Promise<void> {
  if (terminal.platform !== 'win32' || !terminal.input.isTTY || !terminal.output.isTTY) return

  terminal.output.write('\nPress Enter to close...')
  await new Promise<void>((resolve) => {
    terminal.input.once('data', () => {
      terminal.input.pause()
      resolve()
    })
    terminal.input.resume()
  })
}

export function printStartupDetails(name: string, port: number, host: string): void {
  const localUrls = getLocalUrls(port, host)
  const networkUrls = getNetworkUrls(port, host)

  console.log('')
  console.log(`${pc.green('Ready')} ${pc.bold(`${name} is running`)}`)
  printStartupRow('Port', String(port))
  printStartupRows(
    'Local',
    localUrls.map((url) => pc.cyan(url))
  )
  printStartupRows(
    'Network',
    networkUrls.length > 0
      ? networkUrls.map((url) => pc.cyan(url))
      : [pc.dim(getNetworkUnavailableReason(host))]
  )
  printNetworkQrCode(networkUrls[0])
  console.log('')
}

export function printControlDetails(port: number, adminToken: string): void {
  const url = `http://127.0.0.1:${String(port)}/#token=${adminToken}`
  printStartupRow('Control', pc.cyan(url))
  console.log('')
}

function printStartupRows(label: string, values: string[]): void {
  for (const [index, value] of values.entries()) {
    printStartupRow(index === 0 ? label : '', value)
  }
}

function printNetworkQrCode(networkUrl: string | undefined): void {
  if (!networkUrl) return

  printStartupRow('Scan', pc.dim('network URL QR code'))
  qrcode.generate(networkUrl, { small: true }, (qrCode) => {
    for (const line of qrCode.split('\n')) {
      printStartupRow('', line)
    }
  })
}

function printStartupRow(label: string, value: string): void {
  const formattedLabel = label ? `${label}:` : ''
  console.log(`  ${pc.dim(formattedLabel.padEnd(STARTUP_LABEL_WIDTH))}${value}`)
}
