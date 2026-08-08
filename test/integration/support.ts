import getPort, { portNumbers } from 'get-port'

export function getCurrentCompileTarget(): Bun.Build.CompileTarget {
  if (process.arch !== 'arm64' && process.arch !== 'x64') {
    throw new Error(`Unsupported integration test architecture: ${process.arch}`)
  }

  switch (process.platform) {
    case 'darwin':
      return `bun-darwin-${process.arch}`
    case 'linux':
      return `bun-linux-${process.arch}`
    case 'win32':
      return `bun-windows-${process.arch}`
    default:
      throw new Error(`Unsupported integration test platform: ${process.platform}`)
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
  process: Bun.Subprocess<'ignore', 'ignore', 'pipe'>,
  label: string
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:${String(serverPort)}/`, {
      signal: AbortSignal.timeout(100),
    }).catch(() => undefined)

    if (response?.ok) return
    if (process.exitCode !== null) {
      const errorOutput = await new Response(process.stderr).text()
      throw new Error(`${label} exited during startup: ${errorOutput}`)
    }

    await Bun.sleep(50)
  }

  throw new Error(`Timed out waiting for ${label} to start.`)
}
