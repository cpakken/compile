import { describe, expect, test } from 'bun:test'
import path from 'node:path'

const featureDirectoryPattern = /src\/(?:backup|control|monitoring)\//

describe('runtime bundle boundaries', () => {
  test('standalone runtime excludes every control-plane module', async () => {
    const inputs = await bundledInputs('start.ts')

    expect(inputs.some((input) => input.endsWith('src/runtime/core.ts'))).toBeTrue()
    expect(inputs.filter((input) => featureDirectoryPattern.test(input))).toEqual([])
  })

  test('controlled runtime includes the control-plane modules', async () => {
    const inputs = await bundledInputs('start-with-control.ts')

    expect(inputs.some((input) => input.endsWith('src/control/server.ts'))).toBeTrue()
    expect(inputs.some((input) => input.endsWith('src/backup/backup-manager.ts'))).toBeTrue()
    expect(inputs.some((input) => input.endsWith('src/monitoring/resource-monitor.ts'))).toBeTrue()
  })
})

async function bundledInputs(entryFile: string): Promise<string[]> {
  const result = await Bun.build({
    entrypoints: [path.join(import.meta.dir, entryFile)],
    target: 'bun',
    metafile: true,
  })
  if (!result.success || !result.metafile) {
    throw new Error(`Unable to inspect the ${entryFile} bundle.`)
  }
  return Object.keys(result.metafile.inputs)
}
