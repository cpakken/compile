import { describe, expect, test } from 'bun:test'
import { RequestMetrics } from './request-metrics'

describe('RequestMetrics', () => {
  test('calculates request rate from elapsed sample time', () => {
    const metrics = new RequestMetrics(0)
    metrics.recordRequest()
    metrics.recordRequest()
    metrics.recordRequest()

    expect(metrics.sample(1_500)).toEqual({
      requestsTotal: 3,
      requestsPerSecond: 2,
    })

    metrics.recordRequest()
    expect(metrics.sample(2_500)).toEqual({
      requestsTotal: 4,
      requestsPerSecond: 1,
    })
  })
})
