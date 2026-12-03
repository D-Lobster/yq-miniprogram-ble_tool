/**
 * @file write-queue.ts
 * @brief BLE 串行写入队列，支持合并滑条待发值和会话取消
 * @date 2026-07-14
 */

interface QueueItem {
  payload: ArrayBuffer
  mergeKey?: string
  generation: number
  resolve: () => void
  reject: (error: Error) => void
}

export class WriteSupersededError extends Error {
  constructor() {
    super('已被更新的待发值替换')
    this.name = 'WriteSupersededError'
  }
}

export class WriteQueue {
  private items: QueueItem[] = []
  private running = false
  private generation = 0

  constructor(private writer: (payload: ArrayBuffer) => Promise<void>) {}

  enqueue(payload: ArrayBuffer, mergeKey?: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (mergeKey) {
        const previous = this.items.find(item => item.mergeKey === mergeKey)
        if (previous) {
          previous.reject(new WriteSupersededError())
          previous.payload = payload
          previous.resolve = resolve
          previous.reject = reject
          return
        }
      }
      this.items.push({ payload, mergeKey, generation: this.generation, resolve, reject })
      this.drain()
    })
  }

  cancel(reason = '写入队列已取消'): void {
    this.generation += 1
    const pending = this.items.splice(0)
    pending.forEach(item => item.reject(new Error(reason)))
    this.resolveIdle()
  }

  waitForIdle(): Promise<void> {
    if (!this.running && this.items.length === 0) return Promise.resolve()
    return new Promise(resolve => this.idleWaiters.push(resolve))
  }

  private idleWaiters: Array<() => void> = []

  private resolveIdle(): void {
    if (this.running || this.items.length > 0) return
    const waiters = this.idleWaiters.splice(0)
    waiters.forEach(resolve => resolve())
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.items.length > 0) {
        const item = this.items.shift()!
        if (item.generation !== this.generation) {
          item.reject(new Error('写入会话已失效'))
          continue
        }
        try {
          await this.writer(item.payload)
          if (item.generation === this.generation) item.resolve()
          else item.reject(new Error('写入完成时会话已失效'))
        } catch (e) {
          item.reject(e as Error)
        }
      }
    } finally {
      this.running = false
      this.resolveIdle()
    }
  }
}
