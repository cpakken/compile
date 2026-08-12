import { randomBytes } from 'node:crypto'

const DEFAULT_TTL_MILLISECONDS = 15_000

export interface LiveTicket {
  ticket: string
  expiresAt: number
}

export class LiveTicketStore {
  readonly #tickets = new Map<string, number>()
  readonly #ttlMilliseconds: number

  constructor(ttlMilliseconds = DEFAULT_TTL_MILLISECONDS) {
    this.#ttlMilliseconds = ttlMilliseconds
  }

  issue(now = Date.now()): LiveTicket {
    this.#removeExpired(now)
    const ticket = randomBytes(24).toString('base64url')
    const expiresAt = now + this.#ttlMilliseconds
    this.#tickets.set(ticket, expiresAt)
    return { ticket, expiresAt }
  }

  consume(ticket: string, now = Date.now()): boolean {
    const expiresAt = this.#tickets.get(ticket)
    this.#tickets.delete(ticket)
    return expiresAt !== undefined && expiresAt > now
  }

  #removeExpired(now: number): void {
    for (const [ticket, expiresAt] of this.#tickets) {
      if (expiresAt <= now) this.#tickets.delete(ticket)
    }
  }
}
