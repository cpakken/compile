import type { ControlServerEvent } from './contracts'

export type ControlEventListener = (event: ControlServerEvent) => void

export class ControlEventHub {
  readonly #listeners = new Set<ControlEventListener>()

  publish(event: ControlServerEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event)
      } catch {
        // Live updates are best effort and must not fail the state change that emitted them.
      }
    }
  }

  subscribe(listener: ControlEventListener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}
