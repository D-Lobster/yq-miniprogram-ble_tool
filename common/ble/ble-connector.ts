/**
 * @file ble-connector.ts
 * @brief BLE GATT 连接器 — 适用于需要 GATT 连接的设备（如 Ring / OTA）
 * @date 2026-06-30
 */

import { BleCore } from './ble-core'
import { parseBleError, createBleError } from './ble-errors'
import { isAndroidPlatform as checkIsAndroid } from '../utils/platform'
import { normalizeUuid } from '../framework/custom-card-types'

/** 归一化 UUID，失败返回 null。
 *  不向外抛异常：个别服务 UUID 格式异常时不应让整个服务查找崩掉。 */
function safeNormalizeUuid(value: string | undefined | null): string | null {
  try {
    return normalizeUuid(value || '')
  } catch {
    return null
  }
}

export interface BLEService {
  uuid: string
  isPrimary: boolean
  characteristics: BLECharacteristic[]
}

export interface BLECharacteristic {
  uuid: string
  properties: {
    read: boolean
    write: boolean
    writeDefault: boolean
    writeNoResponse: boolean
    notify: boolean
    indicate: boolean
  }
}

/** One Service result from diagnostic discovery; null characteristics means that Service failed. */
export interface BLEServiceDiscoveryResult {
  uuid: string
  isPrimary: boolean
  characteristics: BLECharacteristic[] | null
  error?: string
}

type NotifyCallback = (charId: string, data: ArrayBuffer, serviceId: string) => void
type DisconnectCallback = () => void
export type BleWriteType = 'write' | 'writeNoResponse'

class BleConnector {
  private core: BleCore
  private deviceId = ''
  private connected = false
  private notifyCallbacks: NotifyCallback[] = []
  private disconnectCallbacks: DisconnectCallback[] = []

  // read() 通过 Notify 完成，resolver 携带实际数据
  private readResolver: ((data: ArrayBuffer) => void) | null = null
  private readRejecter: ((err: Error) => void) | null = null
  private readCharId: string | null = null
  private readServiceId: string | null = null
  private readTimer: number | null = null

  // 保存 wx.onBLECharacteristicValueChange 回调引用，用于精确 remove
  private valueChangeHandler: ((res: any) => void) | null = null

  // 连接状态变化监听（处理意外断连）
  private connectionStateHandler: ((res: any) => void) | null = null

  // MTU 在同一条 GATT 连接上只检查/协商一次；并发调用共享同一个 Promise。
  private mtuAttempted = false
  private mtuPayloadSize = 20
  private mtuPromise: Promise<number> | null = null
  private mtuGeneration = 0

  constructor(core?: BleCore) {
    this.core = core || BleCore.getInstance()
  }

  /** 连接设备 */
  async connect(deviceId: string): Promise<void> {
    await this.core.init()

    this.deviceId = deviceId

    await new Promise<void>((resolve, reject) => {
      wx.createBLEConnection({
        deviceId,
        success: () => {
          this.connected = true
          this.resetMtuState()
          resolve()
        },
        fail: (res) => {
          reject(new Error(`连接失败: ${parseBleError(res)}`))
        }
      })
    })

    // 先注册 BLE 事件监听，再执行 Android 延迟等待，避免延迟期间断连事件丢失
    // --- 注册 Notify 监听 ---
    if (this.valueChangeHandler) {
      ;(wx.offBLECharacteristicValueChange as any)(this.valueChangeHandler)
      this.valueChangeHandler = null
    }
    this.valueChangeHandler = (res) => {
      // 使 read() 成功 — 仅匹配 readCharId（统一小写比较，兼容 Android/iOS 差异）
      if (
        this.readResolver &&
        res.deviceId === this.deviceId &&
        (res.serviceId || '').toLowerCase() === (this.readServiceId || '').toLowerCase() &&
        (res.characteristicId || '').toLowerCase() === (this.readCharId || '').toLowerCase()
      ) {
        if (this.readTimer) {
          clearTimeout(this.readTimer)
          this.readTimer = null
        }
        const r = this.readResolver
        this.readResolver = null
        this.readRejecter = null
        this.readCharId = null
        this.readServiceId = null
        r(res.value)
        // Read 与 Notify 可能使用同一特征。读取完成后仍继续向业务层分发，
        // 避免并发 Notify 被 read resolver 吞掉。
      }

      // 分发给业务回调（严格匹配 deviceId，防止跨实例干扰）
      if (res.deviceId === this.deviceId) {
        const cid = (res.characteristicId || '').toLowerCase()
        console.debug('[BleConnector] notify 数据到达', cid, res.value?.byteLength, 'bytes, callbacks:', this.notifyCallbacks.length)
        if (this.notifyCallbacks.length === 0) {
          console.warn('[BleConnector] notify 数据到达但无注册回调，数据被丢弃! cid:', cid)
        }
        for (const cb of this.notifyCallbacks) {
          cb(cid, res.value, (res.serviceId || '').toLowerCase())
        }
      }
    }
    wx.onBLECharacteristicValueChange(this.valueChangeHandler)

    // --- 注册断连监听 ---
    if (this.connectionStateHandler) {
      ;(wx.offBLEConnectionStateChange as any)(this.connectionStateHandler)
    }
    this.connectionStateHandler = (res: any) => {
      if (res.deviceId === this.deviceId && !res.connected) {
        this._handleDisconnection()
      }
    }
    wx.onBLEConnectionStateChange(this.connectionStateHandler)

    // Android 部分机型需短暂等待 GATT 客户端就绪，否则后续发现服务/订阅可能异常
    if (this.isAndroidPlatform()) {
      await new Promise<void>(r => setTimeout(r, 600))
    }
  }

  /** 断开连接 */
  async disconnect(): Promise<void> {
    if (!this.connected) return

    // 清除监听器（只移除本实例的，不影响其他连接器）
    if (this.valueChangeHandler) {
      ;(wx.offBLECharacteristicValueChange as any)(this.valueChangeHandler)
      this.valueChangeHandler = null
    }
    if (this.connectionStateHandler) {
      ;(wx.offBLEConnectionStateChange as any)(this.connectionStateHandler)
      this.connectionStateHandler = null
    }
    this.notifyCallbacks = []
    this.disconnectCallbacks = []

    // 清除读超时定时器
    if (this.readTimer) {
      clearTimeout(this.readTimer)
      this.readTimer = null
    }
    // 拒绝任何等待中的 read()
    if (this.readRejecter) {
      this.readRejecter(new Error('连接已断开'))
      this.readRejecter = null
    }
    this.readResolver = null
    this.readCharId = null
    this.readServiceId = null

    let timer: ReturnType<typeof setTimeout> | null = null
    await Promise.race([
      new Promise<void>((resolve) => {
        wx.closeBLEConnection({
          deviceId: this.deviceId,
          success: () => resolve(),
          fail: () => resolve(),
        })
      }),
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error('断开连接超时')), 3000)
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer)
    }).catch(() => { /* 超时也继续清理，不阻塞后续逻辑 */ })
    this.connected = false
    this.deviceId = ''
    this.resetMtuState()
  }

  /** 是否已连接 */
  isConnected(): boolean {
    return this.connected
  }

  /** 获取当前设备 ID */
  getDeviceId(): string {
    return this.deviceId
  }

  /** 处理意外断连（由 onBLEConnectionStateChange 触发） */
  private _handleDisconnection(): void {
    this.connected = false
    this.deviceId = ''
    this.resetMtuState()

    // 拒绝等待中的 read()
    if (this.readTimer) {
      clearTimeout(this.readTimer)
      this.readTimer = null
    }
    if (this.readRejecter) {
      this.readRejecter(new Error('连接已断开'))
    }
    this.readResolver = null
    this.readRejecter = null
    this.readCharId = null
    this.readServiceId = null

    // 清空回调
    this.notifyCallbacks = []
    for (const cb of this.disconnectCallbacks) {
      try { cb() } catch (_e) { /* ignore */ }
    }
    this.disconnectCallbacks = []
    if (this.valueChangeHandler) {
      ;(wx.offBLECharacteristicValueChange as any)(this.valueChangeHandler)
      this.valueChangeHandler = null
    }
    if (this.connectionStateHandler) {
      ;(wx.offBLEConnectionStateChange as any)(this.connectionStateHandler)
      this.connectionStateHandler = null
    }
  }

  /**
   * 确保当前连接 MTU 达到目标值。
   *
   * 每条连接只读取/协商一次：当前 MTU 已满足目标时直接复用；Android 未满足时
   * 发起一次协商；iOS 不支持主动协商，只使用系统提供的当前 MTU。
   * 返回值是 ATT 特征值可用负载（MTU - 3），不是原始 MTU。
   */
  async setMtu(value: number): Promise<number> {
    if (!this.connected || !this.deviceId) throw new Error('设备尚未连接，无法检查 MTU')
    if (!Number.isInteger(value) || value < 23 || value > 512) {
      throw new Error(`MTU 目标值无效: ${value}（有效范围 23-512）`)
    }

    if (this.mtuPromise) return this.mtuPromise
    if (this.mtuAttempted) return this.mtuPayloadSize

    // 在任何异步 API 调用前置位，避免快速重复操作触发多次协商。
    this.mtuAttempted = true
    const generation = this.mtuGeneration
    const deviceId = this.deviceId
    const promise = this.ensureMtu(value, deviceId)
      .then(payloadSize => {
        if (generation !== this.mtuGeneration || deviceId !== this.deviceId) {
          throw new Error('MTU 检查期间连接已变更')
        }
        this.mtuPayloadSize = payloadSize
        return payloadSize
      })
      .finally(() => {
        if (this.mtuPromise === promise) this.mtuPromise = null
      })
    this.mtuPromise = promise
    return promise
  }

  /** 检查当前 MTU，必要时在 Android 上发起本连接唯一一次协商。 */
  private async ensureMtu(targetMtu: number, deviceId: string): Promise<number> {
    const currentMtu = await this.getCurrentMtu(deviceId)
    if (currentMtu !== null && currentMtu >= targetMtu) {
      console.log(`[BleConnector] 当前 MTU ${currentMtu} 已满足目标 ${targetMtu}，跳过协商`)
      return this.mtuToPayload(currentMtu)
    }

    if (!this.isAndroidPlatform()) {
      const effectiveMtu = currentMtu ?? 23
      console.log(`[BleConnector] 当前平台不支持主动协商 MTU，使用 ${effectiveMtu}`)
      return this.mtuToPayload(effectiveMtu)
    }

    return new Promise<number>((resolve) => {
      wx.setBLEMTU({
        deviceId,
        mtu: targetMtu,
        success: (res) => {
          console.log(`[BleConnector] MTU 协商完成: target=${targetMtu}, actual=${res.mtu}`)
          resolve(this.mtuToPayload(res.mtu))
        },
        fail: () => {
          // 协商失败后不在本连接重复请求，回读实际 MTU并安全降级。
          this.getCurrentMtu(deviceId).then(mtu => resolve(this.mtuToPayload(mtu ?? 23)))
        },
      })
    })
  }

  /** 获取系统当前 MTU；读取失败返回 null，由调用方使用默认 MTU 23。 */
  private getCurrentMtu(deviceId: string): Promise<number | null> {
    return new Promise<number | null>((resolve) => {
      wx.getBLEMTU({
        deviceId,
        success: res => resolve(res.mtu),
        fail: () => resolve(null),
      })
    })
  }

  private mtuToPayload(mtu: number): number {
    return Math.max(20, mtu - 3)
  }

  private resetMtuState(): void {
    this.mtuGeneration += 1
    this.mtuAttempted = false
    this.mtuPayloadSize = 20
    this.mtuPromise = null
  }

  /**
   * Android 连接优先级提升（仅最佳可用途径，不保证效果）。
   *
   * ⚠️ 微信小程序没有标准 API 可从 Central 端主动发起 Connection Parameter Update。
   *    `setBLEConnectionPriority` 仅在部分新版基础库支持，且效果因厂商而异。
   *    如需可靠的低延迟连接，建议设备端（Peripheral）在连接后主动发起
   *    Connection Parameter Update Request（例如将连接间隔设为 7.5-15ms）。
   */
  async requestHighConnectionPriority(): Promise<void> {
    if (!this.isAndroidPlatform() || !this.connected) return

    const setPriority = (wx as any).setBLEConnectionPriority
    if (typeof setPriority !== 'function') {
      console.warn('[BleConnector] setBLEConnectionPriority 不可用，连接参数保持默认')
      return
    }

    await new Promise<void>((resolve) => {
      setPriority({
        deviceId: this.deviceId,
        priority: 'high',
        success: () => {
          console.log('[BleConnector] setBLEConnectionPriority 成功')
          resolve()
        },
        fail: () => {
          console.warn('[BleConnector] setBLEConnectionPriority 失败（基础库不支持）')
          resolve()
        },
      })
    })
  }

  /**
   * 逐个发现 Service 的 Characteristics，并保留单个 Service 的失败结果。
   *
   * 与 discoverAllServices() 的 fail-fast 语义分开，供 GATT Inventory /
   * 诊断工具使用；不改变现有业务调用的行为。
   */
  async discoverGattServicesDetailed(): Promise<BLEServiceDiscoveryResult[]> {
    const deviceId = this.deviceId
    if (!this.connected || !deviceId) {
      throw new Error('设备尚未连接，无法发现 GATT 服务')
    }

    const services = await this.discoverServices()
    this.assertDiscoveryConnection(deviceId)

    const results: BLEServiceDiscoveryResult[] = []
    for (const service of services) {
      try {
        const characteristics = await this.discoverCharacteristics(service.uuid)
        this.assertDiscoveryConnection(deviceId)
        results.push({
          uuid: service.uuid,
          isPrimary: service.isPrimary,
          characteristics,
        })
      } catch (error) {
        // 若连接已断开或已切换，属于整次发现取消，而不是单个 Service 失败。
        this.assertDiscoveryConnection(deviceId)
        results.push({
          uuid: service.uuid,
          isPrimary: service.isPrimary,
          characteristics: null,
          error: (error as Error).message || String(error),
        })
      }
    }
    return results
  }

  /** 发现所有服务及特征 */
  async discoverAllServices(): Promise<BLEService[]> {
    const services = await this.discoverServices()

    const result: BLEService[] = []
    for (const svc of services) {
      const chars = await this.discoverCharacteristics(svc.uuid)
      result.push({
        uuid: svc.uuid,
        isPrimary: svc.isPrimary,
        characteristics: chars,
      })
    }
    return result
  }

  /** 查找特定 UUID 的服务
   *  @note 微信返回的服务 UUID 格式与平台/机型有关：可能是 4 位短格式（FEC0），
   *        也可能是 128 位长格式（0000FEC0-0000-1000-8000-00805F9B34FB）。
   *        本项目内 OTA 卡片一直用长格式，而戒指卡片用短格式，两边比较方式又不同，
   *        导致 "0000FEC0-..." === "FEC0" 恒为 false、始终找不到服务。
   *        这里统一归一化成 128 位后再比较，两种格式都能命中。 */
  async findService(targetUuid: string): Promise<BLEService | null> {
    const services = await this.discoverAllServices()
    const target = safeNormalizeUuid(targetUuid)
    if (!target) return null

    const svc = services.find(s => safeNormalizeUuid(s.uuid) === target)
    return svc || null
  }

  /** 向特征值写数据 */
  async write(
    serviceId: string,
    charId: string,
    data: ArrayBuffer,
    writeType: BleWriteType = 'write',
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      wx.writeBLECharacteristicValue({
        deviceId: this.deviceId,
        serviceId,
        characteristicId: charId,
        value: data,
        writeType,
        success: () => resolve(),
        fail: (res) => reject(createBleError(res)),
      })
    })
  }

  /** 读取特征值（超时默认 5000ms，设为 0 表示不超时）
   *  @param timeout 超时毫秒数，默认 5000 */
  async read(serviceId: string, charId: string, timeout = 5000): Promise<ArrayBuffer> {
    // 拒绝前一次未完成的 read（防止并发读导致 Promise 永远挂起）
    if (this.readRejecter) {
      this.readRejecter(new Error('read 被新的 read 调用覆盖'))
      this.readRejecter = null
    }
    if (this.readTimer) {
      clearTimeout(this.readTimer)
      this.readTimer = null
    }
    this.readResolver = null
    this.readCharId = null
    this.readServiceId = null

    return new Promise<ArrayBuffer>((resolve, reject) => {
      this.readCharId = charId
      this.readServiceId = serviceId
      this.readResolver = resolve
      this.readRejecter = reject

      // 超时定时器
      if (timeout > 0) {
        this.readTimer = setTimeout(() => {
          if (this.readResolver) {
            const err = new Error(`读取特征值超时 (${timeout}ms)`)
            this.readResolver = null
            this.readRejecter = null
            this.readCharId = null
            this.readServiceId = null
            this.readTimer = null
            reject(err)
          }
        }, timeout) as unknown as number
      }

      wx.readBLECharacteristicValue({
        deviceId: this.deviceId,
        serviceId,
        characteristicId: charId,
        success: () => {
          // 数据通过 onBLECharacteristicValueChange 回调返回
          // resolver 已设置，等待 Notify 触发
        },
        fail: (res) => {
          if (this.readTimer) {
            clearTimeout(this.readTimer)
            this.readTimer = null
          }
          this.readResolver = null
          this.readRejecter = null
          this.readCharId = null
          this.readServiceId = null
          reject(createBleError(res))
        },
      })
    })
  }

  /** 订阅 Notify/Indicate；可选在 GATT 属性刷新后等待指定时间再写 CCCD。 */
  async subscribeNotify(
    serviceId: string,
    charId: string,
    beforeEnableDelayMs = 0,
  ): Promise<void> {
    return this.setNotifyState(serviceId, charId, true, beforeEnableDelayMs)
  }

  /** 取消订阅 Notify */
  async unsubscribeNotify(serviceId: string, charId: string): Promise<void> {
    return this.setNotifyState(serviceId, charId, false)
  }

  /** 注册 Notify 数据回调 */
  onNotify(cb: NotifyCallback): void {
    this.notifyCallbacks.push(cb)
  }

  /** 移除 Notify 数据回调 */
  offNotify(cb: NotifyCallback): void {
    const idx = this.notifyCallbacks.indexOf(cb)
    if (idx !== -1) this.notifyCallbacks.splice(idx, 1)
  }

  /** 注册意外断连回调 */
  onDisconnected(cb: DisconnectCallback): void {
    this.disconnectCallbacks.push(cb)
  }

  /** 移除意外断连回调 */
  offDisconnected(cb: DisconnectCallback): void {
    const idx = this.disconnectCallbacks.indexOf(cb)
    if (idx !== -1) this.disconnectCallbacks.splice(idx, 1)
  }

  // ====== 私有方法 ======

  /** 统一设置 Notify 状态（subscribe/unsubscribe 的内部实现） */
  private async setNotifyState(
    serviceId: string,
    charId: string,
    state: boolean,
    beforeEnableDelayMs = 0,
  ): Promise<void> {
    // Android/iOS 都需要在 notify 前重新获取特征值，确保平台 GATT 缓存同步。
    if (state) {
      await this.discoverServices()
      await this.discoverCharacteristics(serviceId)
      if (beforeEnableDelayMs > 0) {
        const delayMs = Math.min(Math.max(Math.floor(beforeEnableDelayMs), 0), 5000)
        console.info(`[BleConnector] GATT 属性刷新完成，等待 ${delayMs}ms 后启用 Notify/Indicate`)
        await new Promise<void>(resolve => setTimeout(resolve, delayMs))
      }
    }

    return new Promise<void>((resolve, reject) => {
      console.log(`[BleConnector] notifyBLECharacteristicValueChange deviceId=${this.deviceId} service=${serviceId} char=${charId} state=${state}`)
      wx.notifyBLECharacteristicValueChange({
        deviceId: this.deviceId,
        serviceId,
        characteristicId: charId,
        state,
        success: () => {
          console.log(`[BleConnector] notifyBLECharacteristicValueChange 成功 char=${charId}`)
          resolve()
        },
        fail: (res) => {
          console.error(`[BleConnector] notifyBLECharacteristicValueChange 失败 char=${charId}:`, res)
          reject(createBleError(res))
        },
      })
    })
  }

  private assertDiscoveryConnection(deviceId: string): void {
    if (!this.connected || this.deviceId !== deviceId) {
      throw new Error('GATT 服务发现期间连接已断开或已切换')
    }
  }

  private discoverServices(): Promise<WechatMiniprogram.BLEService[]> {
    return new Promise<WechatMiniprogram.BLEService[]>((resolve, reject) => {
      wx.getBLEDeviceServices({
        deviceId: this.deviceId,
        success: (res) => resolve(res.services),
        fail: (res) => reject(new Error(parseBleError(res))),
      })
    })
  }

  private discoverCharacteristics(serviceId: string): Promise<BLECharacteristic[]> {
    return new Promise<BLECharacteristic[]>((resolve, reject) => {
      wx.getBLEDeviceCharacteristics({
        deviceId: this.deviceId,
        serviceId,
        success: (res) => {
          const chars: BLECharacteristic[] = res.characteristics.map(c => ({
            uuid: c.uuid,
            properties: {
              read: c.properties.read || false,
              write: c.properties.write || false,
              writeDefault: c.properties.writeDefault || false,
              writeNoResponse: c.properties.writeNoResponse || false,
              notify: c.properties.notify || false,
              indicate: c.properties.indicate || false,
            }
          }))
          resolve(chars)
        },
        fail: (res) => reject(new Error(parseBleError(res))),
      })
    })
  }

  /** 判断当前平台是否为 Android */
  private isAndroidPlatform(): boolean {
    return checkIsAndroid()
  }
}

export { BleConnector }
