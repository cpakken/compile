const QUIESCE_TIMEOUT_MS = 30_000

export class ApplicationGate {
  #quiescing = false
  #activeRequests = 0
  readonly #idleWaiters = new Set<() => void>()

  async run<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.#quiescing) {
      throw new ApplicationUnavailableError()
    }

    this.#activeRequests += 1
    try {
      return await operation()
    } finally {
      this.#activeRequests -= 1
      if (this.#activeRequests === 0) {
        for (const resolve of this.#idleWaiters) resolve()
        this.#idleWaiters.clear()
      }
    }
  }

  async withQuiescence<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.#quiescing) throw new Error('The application is already quiescing.')
    this.#quiescing = true
    try {
      await this.#waitUntilIdle()
      return await operation()
    } finally {
      this.#quiescing = false
    }
  }

  async #waitUntilIdle(): Promise<void> {
    if (this.#activeRequests === 0) return
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        new Promise<void>((resolve) => this.#idleWaiters.add(resolve)),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Timed out waiting for active application requests.')),
            QUIESCE_TIMEOUT_MS
          )
        }),
      ])
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  }
}

export class ApplicationUnavailableError extends Error {
  constructor() {
    super('The application is briefly unavailable while a data snapshot is created.')
  }
}
