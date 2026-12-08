import type { TextResponseRule, TextBinding, CommandTemplate } from './custom-card-types'

/**
 * Backward compatibility for TS-PKE firmware that reports CONNECTED without
 * appending the optional Bonding field. This confirms the STATUS transaction
 * completed, but does not claim that Bonding was queried or confirmed.
 */
export function resolveTextResponseRule(command: CommandTemplate): TextResponseRule | undefined {
  const rule = command.response
  if (!rule) return undefined

  const template = command.template.trim().toUpperCase()
  if (template === 'AT+STATUS?' &&
    rule.match === 'exact' &&
    rule.success.includes('AT+STATUS=CONNECTED,BONDED') &&
    rule.success.includes('AT+STATUS=CONNECTED,UNBONDED') &&
    !rule.success.includes('AT+STATUS=CONNECTED')) {
    return {
      ...rule,
      success: [...rule.success, 'AT+STATUS=CONNECTED'],
    }
  }

  return rule
}

export function extractText(frame: string, binding: TextBinding): string | undefined {
  if (!frame.startsWith(binding.prefix)) return undefined
  let value = frame.slice(binding.prefix.length)
  if (binding.suffix !== undefined) {
    if (!value.endsWith(binding.suffix)) return undefined
    if (binding.suffix.length) value = value.slice(0, -binding.suffix.length)
  }
  if (binding.separator !== undefined) {
    const part = value.split(binding.separator)[binding.index ?? 0]
    if (part === undefined) return undefined
    value = part
  }
  return binding.mapping?.find(item => item.value === value)?.label ?? value
}

interface PendingTransaction {
  id: number
  rule: TextResponseRule
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface ActiveTransaction {
  id: number
  reject: (error: Error) => void
  cancellation: Promise<never>
  cancelled: boolean
  error?: Error
}

/**
 * Text response transactions are intentionally single-flight.
 *
 * A timeout or cancellation makes the response stream ambiguous: without a
 * protocol-level sequence number, a late response cannot be attributed safely.
 * In that state all commands are blocked until the BLE connection is reset.
 */
export class TextTransaction {
  private pending?: PendingTransaction
  private active?: ActiveTransaction
  private busy = false
  private desynchronized = false
  private nextId = 1

  get isBusy(): boolean { return this.busy }
  get requiresReconnect(): boolean { return this.desynchronized }

  assertAvailable(): void {
    if (this.busy) throw new Error('设备正在等待上一条命令完成，请稍后操作')
    if (this.desynchronized) {
      throw new Error('上一次命令响应超时或已取消，响应归属不确定；请断开并重新连接设备后重试')
    }
  }

  async run(
    write: () => Promise<void>,
    rule?: TextResponseRule,
    beforeWrite?: () => Promise<void>,
  ): Promise<void> {
    this.assertAvailable()
    this.busy = true
    const id = this.nextId++
    let rejectCancellation!: (error: Error) => void
    const cancellation = new Promise<never>((_resolve, reject) => {
      rejectCancellation = reject
    })
    this.active = { id, reject: rejectCancellation, cancellation, cancelled: false }

    let preflightPromise: Promise<void> | undefined
    let responsePromise: Promise<void> | undefined
    let writePromise: Promise<void> | undefined

    try {
      // Drain older writes before arming the matcher, so their notifications
      // cannot be mistaken for the response to this command.
      if (beforeWrite) {
        preflightPromise = Promise.resolve().then(beforeWrite)
        await Promise.race([preflightPromise, cancellation])
      }
      if (this.active?.id !== id || this.active.cancelled) {
        throw this.active?.error || new Error('命令事务已取消')
      }

      if (!rule) {
        writePromise = Promise.resolve().then(write)
        await Promise.race([writePromise, cancellation])
        return
      }

      responsePromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.cancel('等待设备响应超时；请断开并重新连接设备后重试', true)
        }, rule.timeoutMs)
        this.pending = { id, rule, resolve, reject, timer }
      })

      // Arm the matcher before the GATT write to avoid missing a fast Notify.
      writePromise = Promise.resolve().then(write)
      await Promise.race([Promise.all([writePromise, responsePromise]), cancellation])
    } catch (error) {
      // A failed write is ambiguous: the peripheral may have received it even
      // if the local write callback failed. A protocol failure response is not.
      if (this.pending?.id === id) {
        this.cancel('命令事务失败，响应归属不确定；请重新连接设备', true)
      }
      // Keep the single-flight lock until preflight and any queued GATT write
      // have actually settled; otherwise a new command could overlap the old one.
      const tasks = [preflightPromise, writePromise, responsePromise]
        .filter((task): task is Promise<void> => Boolean(task))
      await Promise.allSettled(tasks)
      throw error
    } finally {
      if (this.pending?.id === id) {
        this.cancel('命令事务已结束，响应归属不确定', true)
      }
      if (this.active?.id === id) this.active = undefined
      this.busy = false
    }
  }

  receive(frame: string): void {
    const pending = this.pending
    if (!pending) return
    const matches = (pattern: string) => pending.rule.match === 'prefix'
      ? frame.startsWith(pattern)
      : frame === pattern

    if (pending.rule.failure?.some(matches)) {
      this.pending = undefined
      clearTimeout(pending.timer)
      pending.reject(new Error('设备返回失败：' + frame))
      return
    }
    if (!pending.rule.success.some(matches)) return

    this.pending = undefined
    clearTimeout(pending.timer)
    pending.resolve()
  }

  /** Cancel an active transaction. By default, require a reconnect to resync. */
  cancel(message = '通信已取消', quarantine = true): void {
    if (this.busy && this.active && !this.active.cancelled) {
      const error = new Error(message)
      this.active.cancelled = true
      this.active.error = error
      if (quarantine) this.desynchronized = true
      this.active.reject(error)
    }
    const pending = this.pending
    if (!pending) return
    this.pending = undefined
    clearTimeout(pending.timer)
    if (quarantine) this.desynchronized = true
    pending.reject(new Error(message))
  }

  /** Call only after the old BLE connection is known to be closed/reset. */
  reset(): void {
    this.cancel('BLE 连接已重置', false)
    this.desynchronized = false
  }
}
