import { describe, expect, test } from 'bun:test'
import { waitForFatalErrorAcknowledgement } from './terminal'

describe('fatal error acknowledgement', () => {
  test('keeps an interactive Windows terminal open until it receives input', async () => {
    const input = new TestInput(true)
    const output = new TestOutput(true)
    let completed = false

    const acknowledgement = waitForFatalErrorAcknowledgement({
      platform: 'win32',
      input,
      output,
    }).then(() => {
      completed = true
    })

    await Promise.resolve()
    expect(completed).toBeFalse()
    expect(input.resumed).toBeTrue()
    expect(output.text).toBe('\nPress Enter to close...')

    input.sendData()
    await acknowledgement

    expect(completed).toBeTrue()
    expect(input.paused).toBeTrue()
  })

  test.each([
    ['a non-Windows terminal', 'darwin' as const, true, true],
    ['non-interactive input', 'win32' as const, false, true],
    ['non-interactive error output', 'win32' as const, true, false],
  ])('returns immediately for %s', async (_label, platform, inputIsTTY, outputIsTTY) => {
    const input = new TestInput(inputIsTTY)
    const output = new TestOutput(outputIsTTY)

    await waitForFatalErrorAcknowledgement({ platform, input, output })

    expect(input.resumed).toBeFalse()
    expect(output.text).toBe('')
  })
})

class TestInput {
  readonly isTTY: boolean
  resumed = false
  paused = false
  private dataListener: (() => void) | undefined

  constructor(isTTY: boolean) {
    this.isTTY = isTTY
  }

  once(_event: 'data', listener: () => void): void {
    this.dataListener = listener
  }

  resume(): void {
    this.resumed = true
  }

  pause(): void {
    this.paused = true
  }

  sendData(): void {
    this.dataListener?.()
  }
}

class TestOutput {
  readonly isTTY: boolean
  text = ''

  constructor(isTTY: boolean) {
    this.isTTY = isTTY
  }

  write(message: string): void {
    this.text += message
  }
}
