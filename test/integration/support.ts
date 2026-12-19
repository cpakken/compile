import getPort, { portNumbers } from 'get-port'
export { getHostCompileTarget } from '../../src/targets'

// Compiled macOS binaries need their ad-hoc signature refreshed before execution.
export function signExecutableForCurrentPlatform(outputFile: string): void {
  if (process.platform !== 'darwin') return
  const result = Bun.spawnSync(['codesign', '--force', '--sign', '-', outputFile])
  if (result.exitCode !== 0) {
    throw new Error(`Unable to sign integration executable: ${result.stderr.toString()}`)
  }
}

export async function getDistinctPorts(count: number): Promise<number[]> {
  const start = 20_000
  const end = 60_000
  const ports: number[] = []
  while (ports.length < count) {
    const port = await getPort({ port: portNumbers(start, end), exclude: ports })
    ports.push(port)
  }
  return ports
}

export async function waitForServer(
  serverPort: number,
  childProcess: Bun.Subprocess<'ignore', 'ignore', 'pipe'>,
  label: string
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:${String(serverPort)}/`, {
      signal: AbortSignal.timeout(100),
    }).catch(() => undefined)

    if (response?.ok) return
    if (childProcess.exitCode !== null) {
      const errorOutput = await new Response(childProcess.stderr).text()
      throw new Error(`${label} exited during startup: ${errorOutput}`)
    }

    await Bun.sleep(50)
  }

  throw new Error(`Timed out waiting for ${label} to start.`)
}
