/**
 * @file ble-security-manager.ts
 * @brief Observe BLE security requirements and device-reported pairing / bonding results.
 *
 * SMP, link encryption and key storage remain owned by the phone OS and peripheral
 * BLE stack. This manager only records explicit GATT security errors and documented
 * device protocol responses. It never infers encryption or Bonding from a GATT write.
 */

export type BleSecurityOperation = 'read' | 'write' | 'notify'
export type BleSecurityFailureKind = 'authentication' | 'encryption' | 'authorization'
export type BlePairingStatus = 'not-started' | 'requested' | 'ready' | 'success' | 'failed' | 'already-bonded'
export type BleLinkSecurityStatus =
  | 'unknown'
  | 'authentication-required'
  | 'encryption-required'
  | 'authorization-required'
  | 'access-verified'
export type BleBondingStatus = 'unknown' | 'bonded' | 'unbonded'
export type BleLinkEncryptionStatus = 'unknown' | 'enabled' | 'disabled' | 'failed'
export type BleSystemBondingStatus = 'unknown' | 'paired' | 'not-paired' | 'unsupported' | 'query-failed'
export type BleSecurityState =
  | 'idle'
  | 'application-requested'
  | 'pairing-ready'
  | 'pairing-success'
  | 'pairing-failed'
  | 'bonded'
  | 'unbonded'
  | 'security-required'
  | 'access-verified'
  | 'encryption-enabled'
  | 'encryption-disabled'
  | 'encryption-failed'

export interface BleSecuritySnapshot {
  deviceId: string
  state: BleSecurityState
  pairingStatus: BlePairingStatus
  linkSecurityStatus: BleLinkSecurityStatus
  linkEncryptionStatus: BleLinkEncryptionStatus
  bondingStatus: BleBondingStatus
  /** Phone OS bond database result; independent from peripheral-reported Bonding. */
  systemBondingStatus: BleSystemBondingStatus
  systemBondingMessage: string
  failureKind?: BleSecurityFailureKind
  failedOperation?: BleSecurityOperation
  endpoint?: string
  rawEvent?: string
  message: string
  systemManaged: true
  /** True only after an explicit device response confirms a stored bond record. */
  bondingConfirmed: boolean
  updatedAt: number
}

export interface BleSecurityErrorLike {
  code?: number
  errCode?: number
  message?: string
  errMsg?: string
  rawMessage?: string
  attErrorCode?: number
  gattStatus?: number
  status?: number
  [key: string]: unknown
}

export type BleSecurityListener = (snapshot: BleSecuritySnapshot) => void

export function classifyBleSecurityFailure(error: unknown): BleSecurityFailureKind | null {
  if (!error || (typeof error !== 'object' && typeof error !== 'string')) return null
  const item = error as BleSecurityErrorLike
  const source = [
    item.rawMessage,
    item.errMsg,
    item.message,
    typeof error === 'string' ? error : '',
  ].filter(Boolean).join(' ').toLowerCase()

  if (/insufficient authentication|authentication required|gatt_insufficient_authentication|att error[^a-z0-9]*0x0?5\b|att error[^a-z0-9]*5\b|gatt status[^a-z0-9]*5\b/.test(source)) {
    return 'authentication'
  }
  if (/insufficient encryption|encryption required|gatt_insufficient_encryption|att error[^a-z0-9]*0x0?f\b|att error[^a-z0-9]*15\b|gatt status[^a-z0-9]*15\b/.test(source)) {
    return 'encryption'
  }
  if (/insufficient authorization|authorization required|gatt_insufficient_authorization/.test(source)) {
    return 'authorization'
  }

  // Only explicit ATT/GATT status fields are interpreted numerically.
  // Generic WeChat errCode/code values are platform API errors and are ambiguous.
  const attCode = item.attErrorCode
  const gattStatus = item.gattStatus
  const explicitStatus = typeof attCode === 'number' ? attCode
    : typeof gattStatus === 'number' ? gattStatus : undefined
  if (explicitStatus === 0x05 || explicitStatus === 5) return 'authentication'
  if (explicitStatus === 0x0f || explicitStatus === 15) return 'encryption'
  if (explicitStatus === 0x08 || explicitStatus === 8) return 'authorization'
  return null
}

function failureMessage(kind: BleSecurityFailureKind, operation: BleSecurityOperation): string {
  const reason = kind === 'authentication' ? '身份认证'
    : kind === 'encryption' ? '链路加密' : '访问授权'
  const action = operation === 'read' ? '读取' : operation === 'write' ? '写入' : '订阅通知'
  return `设备要求 BLE ${reason}后才能执行${action}。如果手机系统弹出配对或授权提示，请按系统提示完成；完成后请手动重试。配对方式由手机系统 / BLE 协议栈决定，小程序不会自行选择或自动重发控制命令。`
}

function initialSnapshot(deviceId: string): BleSecuritySnapshot {
  return {
    deviceId,
    state: 'idle',
    pairingStatus: 'not-started',
    linkSecurityStatus: 'unknown',
    linkEncryptionStatus: 'unknown',
    bondingStatus: 'unknown',
    systemBondingStatus: 'unknown',
    systemBondingMessage: '尚未查询手机系统绑定状态。',
    message: 'BLE 安全状态尚未触发；配对由手机系统和外设协议栈协商处理。',
    systemManaged: true,
    bondingConfirmed: false,
    updatedAt: Date.now(),
  }
}

export class BleSecurityManager {
  private snapshot: BleSecuritySnapshot | null = null
  private listeners: BleSecurityListener[] = []

  getSnapshot(deviceId?: string): BleSecuritySnapshot | null {
    if (!this.snapshot || (deviceId && this.snapshot.deviceId !== deviceId)) return null
    return { ...this.snapshot }
  }

  beginSession(deviceId: string): void {
    if (!deviceId) return
    this.publish(initialSnapshot(deviceId))
  }

  /** Store the phone OS bond query separately from device-reported Bonding. */
  observeSystemBondingStatus(
    deviceId: string,
    status: BleSystemBondingStatus,
    message: string,
    rawEvent?: string,
  ): void {
    if (!deviceId) return
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) this.beginSession(deviceId)
    const current = this.snapshot as BleSecuritySnapshot
    this.publish({
      ...current,
      systemBondingStatus: status,
      systemBondingMessage: message,
      rawEvent: rawEvent || current.rawEvent,
      updatedAt: Date.now(),
    })
  }

  markApplicationPairingRequested(deviceId: string): void {
    if (!deviceId) return
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) this.beginSession(deviceId)
    const current = this.snapshot as BleSecuritySnapshot

    // Do not restart a pairing flow already confirmed ready / successful / bonded.
    // A previous failed attempt is retryable and returns to requested here.
    if (current.pairingStatus === 'ready' || current.pairingStatus === 'success' ||
      current.pairingStatus === 'already-bonded' || current.bondingConfirmed) return

    this.publish({
      ...current,
      state: 'application-requested',
      pairingStatus: 'requested',
      message: '正在发送设备应用层配对请求，等待设备返回配对就绪状态。实际 SMP 配对由手机系统和外设 BLE 协议栈处理。',
      updatedAt: Date.now(),
    })
  }

  markApplicationPairingRequestFailed(deviceId: string, reason: string): void {
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) return
    const current = this.snapshot
    // Preserve a concrete device result if it arrived before the write promise settled.
    if (current.state !== 'application-requested' || current.pairingStatus !== 'requested') return
    this.publish({
      ...current,
      state: 'pairing-failed',
      pairingStatus: 'failed',
      message: reason || '配对请求未能发送到设备。',
      updatedAt: Date.now(),
    })
  }

  /**
   * Record an explicit link-encryption result reported by the peripheral BLE stack.
   * The Notify wire format is intentionally not assumed here; connect the parser
   * only after the firmware event format has been agreed and implemented.
   */
  observeEncryptionChange(
    deviceId: string,
    status: Exclude<BleLinkEncryptionStatus, 'unknown'>,
    reason?: string,
  ): void {
    if (!deviceId) return
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) this.beginSession(deviceId)
    const current = this.snapshot as BleSecuritySnapshot
    const state: BleSecurityState = status === 'enabled' ? 'encryption-enabled'
      : status === 'disabled' ? 'encryption-disabled' : 'encryption-failed'
    const message = status === 'enabled' ? '设备 BLE 协议栈报告：链路加密已启用。'
      : status === 'disabled' ? '设备 BLE 协议栈报告：当前链路未启用加密。'
        : `设备 BLE 协议栈报告：链路加密失败。${reason ? `原因：${reason}` : ''}`
    this.publish({
      ...current,
      state,
      linkEncryptionStatus: status,
      rawEvent: reason || current.rawEvent,
      message,
      updatedAt: Date.now(),
    })
  }

  /**
   * Observe documented ASCII protocol responses received through the configured
   * Notify stream. This is device-reported state, not a direct read of the phone
   * OS bond database or a substitute for native SMP / encryption callbacks.
   */
  observeDeviceMessage(deviceId: string, message: string): boolean {
    if (!deviceId || typeof message !== 'string') return false
    const line = message.replace(/[\r\n\0]+$/g, '').trim()
    if (!line) return false
    const normalized = line.toUpperCase()
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) this.beginSession(deviceId)
    const current = this.snapshot as BleSecuritySnapshot
    const base = { ...current, rawEvent: line, updatedAt: Date.now() }

    if (normalized === 'AT+PAIR=READY') {
      this.publish({
        ...base,
        state: 'pairing-ready',
        pairingStatus: 'ready',
        message: '设备已开放本次配对授权，手机系统将按设备安全要求处理 BLE 配对。',
      })
      return true
    }

    if (normalized === 'AT+PAIR=SUCCESS') {
      this.publish({
        ...base,
        state: 'pairing-success',
        pairingStatus: 'success',
        message: '设备报告 BLE 配对成功；绑定信息是否已持久保存，以设备 Bonding 结果为准。',
      })
      return true
    }

    const pairFailure = line.match(/^AT\+PAIR=FAIL(?:,(.*))?$/i)
    if (pairFailure || normalized === 'AT+PAIR=BUSY' || normalized === 'AT+PAIR=CANCELLED') {
      const reason = pairFailure?.[1]?.trim()
      const detail = normalized === 'AT+PAIR=BUSY' ? '设备当前已有配对请求正在处理'
        : normalized === 'AT+PAIR=CANCELLED' ? '设备已取消本次配对授权'
          : reason ? `设备返回原因：${reason}` : '设备未提供失败原因'
      this.publish({
        ...base,
        state: 'pairing-failed',
        pairingStatus: 'failed',
        message: `设备报告配对未完成。 ${detail}。`,
      })
      return true
    }

    if (normalized === 'AT+PAIR=ALREADY_BONDED') {
      this.publish({
        ...base,
        state: 'bonded',
        pairingStatus: 'already-bonded',
        bondingStatus: 'bonded',
        bondingConfirmed: true,
        message: '设备报告已存在绑定记录，本次无需重新配对。',
      })
      return true
    }

    if (normalized === 'AT+BOND=SUCCESS' || normalized === 'AT+BOND=1' ||
      normalized === 'AT+STATUS=CONNECTED,BONDED') {
      this.publish({
        ...base,
        state: 'bonded',
        bondingStatus: 'bonded',
        bondingConfirmed: true,
        message: normalized === 'AT+BOND=SUCCESS'
          ? '设备确认 Bonding 信息保存成功。'
          : '设备状态确认：已存在绑定记录。',
      })
      return true
    }

    if (normalized === 'AT+BOND=0' || normalized === 'AT+STATUS=CONNECTED,UNBONDED') {
      this.publish({
        ...base,
        state: 'unbonded',
        bondingStatus: 'unbonded',
        bondingConfirmed: false,
        message: '设备状态确认：当前没有有效的设备端绑定记录。',
      })
      return true
    }

    return false
  }

  observeOperationFailure(
    deviceId: string,
    operation: BleSecurityOperation,
    error: unknown,
    endpoint?: string,
  ): BleSecuritySnapshot | null {
    const kind = classifyBleSecurityFailure(error)
    if (!kind || !deviceId) return null
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) this.beginSession(deviceId)
    const current = this.snapshot as BleSecuritySnapshot
    const linkSecurityStatus: BleLinkSecurityStatus = kind === 'authentication'
      ? 'authentication-required'
      : kind === 'encryption' ? 'encryption-required' : 'authorization-required'
    const snapshot: BleSecuritySnapshot = {
      ...current,
      state: 'security-required',
      linkSecurityStatus,
      failureKind: kind,
      failedOperation: operation,
      endpoint,
      message: failureMessage(kind, operation) + (endpoint ? `（端点：${endpoint}）` : ''),
      updatedAt: Date.now(),
    }
    this.publish(snapshot)
    return { ...snapshot }
  }

  observeOperationSuccess(deviceId: string, _operation: BleSecurityOperation, endpoint?: string): void {
    if (!this.snapshot || this.snapshot.deviceId !== deviceId) return
    const current = this.snapshot
    if (!['authentication-required', 'encryption-required', 'authorization-required'].includes(current.linkSecurityStatus)) return
    // Only a successful retry of the same endpoint verifies access to that endpoint.
    if (current.endpoint && current.endpoint !== endpoint) return
    this.publish({
      ...current,
      state: 'access-verified',
      linkSecurityStatus: 'access-verified',
      endpoint: current.endpoint,
      message: '此前要求安全访问的 GATT 操作现已成功，当前受保护端点访问已验证；这不等同于读取手机系统 Bonding 数据库。',
      updatedAt: Date.now(),
    })
  }

  clear(deviceId?: string): void {
    if (!this.snapshot || (deviceId && this.snapshot.deviceId !== deviceId)) return
    this.publish(initialSnapshot(this.snapshot.deviceId))
  }

  onChange(listener: BleSecurityListener): () => void {
    this.listeners.push(listener)
    return () => { this.listeners = this.listeners.filter(item => item !== listener) }
  }

  private publish(snapshot: BleSecuritySnapshot): void {
    this.snapshot = snapshot
    for (const listener of [...this.listeners]) {
      try { listener({ ...snapshot }) } catch (_error) { /* isolate UI listeners */ }
    }
  }
}

export const bleSecurityManager = new BleSecurityManager()
