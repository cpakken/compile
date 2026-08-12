export interface RequestMetricSample {
  requestsTotal: number
  requestsPerSecond: number
}

export class RequestMetrics {
  #requestsTotal = 0
  #previousTotal = 0
  #previousSampleTime: number

  constructor(sampleTime = performance.now()) {
    this.#previousSampleTime = sampleTime
  }

  recordRequest(): void {
    this.#requestsTotal += 1
  }

  sample(sampleTime = performance.now()): RequestMetricSample {
    const elapsedSeconds = (sampleTime - this.#previousSampleTime) / 1_000
    const requestsSincePreviousSample = this.#requestsTotal - this.#previousTotal
    const requestsPerSecond =
      elapsedSeconds > 0 ? requestsSincePreviousSample / elapsedSeconds : 0

    this.#previousTotal = this.#requestsTotal
    this.#previousSampleTime = sampleTime
    return { requestsTotal: this.#requestsTotal, requestsPerSecond }
  }
}
