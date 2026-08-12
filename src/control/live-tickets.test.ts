import { describe, expect, test } from 'bun:test'
import { LiveTicketStore } from './live-tickets'

describe('LiveTicketStore', () => {
  test('issues single-use tickets that expire', () => {
    const tickets = new LiveTicketStore(1_000)
    const first = tickets.issue(10_000)
    expect(tickets.consume(first.ticket, 10_500)).toBe(true)
    expect(tickets.consume(first.ticket, 10_500)).toBe(false)

    const expired = tickets.issue(20_000)
    expect(tickets.consume(expired.ticket, 21_000)).toBe(false)
  })
})
