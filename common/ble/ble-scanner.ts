/**
 * @file ble-scanner.ts
 * @brief BLE 广播扫描器 — 适用于广播监听型设备（如 TPMS）
 * @date 2026-07-06
 */

import { BleCore } from './ble-core'
import { parseBleError } from './ble-errors'

export interface ScanDevice {
  deviceId: string
  name: string
  localName: string
  RSSI: number
  advertisData: ArrayBuffer
  advertisServiceUUIDs: string[]
  connectable: boolean
}

export interface ScanFilter {
  nameContains?: string
  deviceId?: string
  services?: string[]
  timeout?: number
  /** 是否只显示可连接设备（GATT 类工具设为 true，广播类工具保持 undefined） */
  connectable?: boolean
}

type DeviceFoundCallback = (device: ScanDevice) => void
type ScanStopCallback = (reason: 'timeout' | 'manual') => void

class BleScanner {
  private core: BleCore
  private isScanning = false
  private stopUnconfirmed = false
  private starting = false
  private stopPending: Promise<boolean> | null = null
  private devices: ScanDevice[] = []
  private callbacks: DeviceFoundCallback[] = []
  private stopCallbacks: ScanStopCallback[] = []
  private timeoutTimer: number | null = null
  private currentFilter: ScanFilter | undefined
  private disposed = false
  private deviceFoundHandler: WechatMiniprogram.OnBluetoothDeviceFoundCallback

  constructor(core?: BleCore) {
    this.core = core || BleCore.getInstance()

    this.deviceFoundHandler = (res) => {
      if (this.disposed || (!this.isScanning && !this.starting)) return

      for (const dev of res.devices) {
        this.handleDevice(dev)
      }
    }
  }

  /** 启动扫描 */
  async start(filter?: ScanFilter): Promise<void> {
    await this.core.init()
    if (this.disposed) return

    // openBluetoothAdapter 可能清除已注册的设备发现监听（部分 Android 机型），
    // 每次 start 先 off 再 on，防止重复注册累积
    ;(wx.offBluetoothDeviceFound as any)(this.deviceFoundHandler)
    wx.onBluetoothDeviceFound(this.deviceFoundHandler)

    const state = await this.core.getState()
    if (this.disposed) return
    if (!state.available) {
      throw Object.assign(new Error('蓝牙不可用，请在系统设置中开启蓝牙'), { errCode: 10001 })
    }

    // 清空设备列表（在扫描开始前完成，避免与发现回调竞态）
    this.devices = []
    this.currentFilter = filter

    // 清除前一次超时（防止 start 被重复调用时旧超时残留）
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = null
    }

    // 开始扫描（传递 services 做系统级过滤，减少功耗）
    this.starting = true
    await new Promise<void>((resolve, reject) => {
      wx.startBluetoothDevicesDiscovery({
        allowDuplicatesKey: true,
        interval: 0,
        powerLevel: 'high',
        services: filter?.services || [],
        success: () => {
          this.starting = false
          if (this.disposed) {
            wx.stopBluetoothDevicesDiscovery({})
            resolve()
            return
          }
          this.isScanning = true
          this.stopUnconfirmed = false
          resolve()
        },
        fail: (res) => {
          this.starting = false
          const error = Object.assign(new Error(parseBleError(res)), { errCode: res.errCode })
          reject(error)
        }
      })
    })

    // 自动超时
    if (this.disposed) return
    const timeout = filter?.timeout ?? 15
    // timeout=0: continuous production monitoring until manual stop.
    if (timeout > 0) {
      this.timeoutTimer = setTimeout(() => {
        this.stop('timeout')
      }, timeout * 1000) as unknown as number
    }
  }

  /** 停止扫描，返回系统是否确认停止 */
  async stop(reason: 'manual' | 'timeout' = 'manual'): Promise<boolean> {
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = null
    }

    if (!this.isScanning && !this.stopUnconfirmed) return true

    if (this.stopPending) return this.stopPending

    // 停止得到系统确认之前继续接收，失败时不能让接收链路静默关闭。
    const pending = new Promise<boolean>((resolve) => {
      wx.stopBluetoothDevicesDiscovery({
        success: () => {
          this.isScanning = false
          this.stopUnconfirmed = false
          this.notifyStop(reason)
          resolve(true)
        },
        fail: async () => {
          try {
            const state = await this.core.getState()
            if (!state.available || !state.discovering) {
              this.isScanning = false
              this.stopUnconfirmed = false
              this.notifyStop(reason)
              resolve(true)
              return
            }
          } catch (_e) { /* 未确认停止，保持接收能力 */ }
          this.isScanning = !this.disposed
          this.stopUnconfirmed = true
          resolve(false)
        },
      })
    })
    this.stopPending = pending
    try { return await pending } finally { this.stopPending = null }
  }

  /** 系统已确认不再扫描：同步本地状态，不再重复调用停止接口。 */
  reconcileStopped(): void {
    if (!this.isScanning && !this.stopUnconfirmed) return
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = null
    }
    this.isScanning = false
    this.stopUnconfirmed = false
    this.notifyStop('manual')
  }

  /** 注册设备发现回调 */
  onDeviceFound(cb: DeviceFoundCallback): void {
    this.callbacks.push(cb)
  }

  /** 注册扫描停止回调（超时/手动停止/异常均触发） */
  onStop(cb: ScanStopCallback): void {
    this.stopCallbacks.push(cb)
  }

  /** 销毁扫描器，释放全局监听和页面回调 */
  destroy(): void {
    const needsStop = this.isScanning || this.stopUnconfirmed
    this.disposed = true
    this.callbacks = []
    this.stopCallbacks = []
    this.currentFilter = undefined
    this.stopUnconfirmed = false

    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = null
    }
    this.isScanning = false
    if (needsStop && !this.stopPending) wx.stopBluetoothDevicesDiscovery({})

    ;(wx.offBluetoothDeviceFound as any)(this.deviceFoundHandler)
  }

  /** 通知所有停止回调（内部调用） */
  private notifyStop(reason: 'manual' | 'timeout'): void {
    for (const cb of this.stopCallbacks) {
      try { cb(reason) } catch (_e) { /* 忽略回调异常 */ }
    }
  }

  private handleDevice(dev: WechatMiniprogram.BlueToothDevice): void {
    // connectable 字段在各手机上报不稳定，不做硬过滤，由业务层后续验证
    const scanDev: ScanDevice = {
      deviceId: dev.deviceId,
      name: dev.name || '',
      localName: dev.localName || '',
      RSSI: dev.RSSI ?? -100,
      advertisData: dev.advertisData || new ArrayBuffer(0),
      advertisServiceUUIDs: dev.advertisServiceUUIDs || [],
      connectable: dev.connectable || false,
    }

    if (!this.matchesFilter(scanDev)) return

    const idx = this.devices.findIndex(d => d.deviceId === scanDev.deviceId)
    let deviceToEmit = scanDev
    if (idx !== -1) {
      const previous = this.devices[idx]
      // Some platforms report the local name only in one advertising/scan-response
      // callback. Preserve already learned identity data when a later duplicate is sparse.
      const serviceUuids = new Map<string, string>()
      ;[...previous.advertisServiceUUIDs, ...scanDev.advertisServiceUUIDs].forEach(uuid => {
        const key = uuid.toUpperCase()
        if (!serviceUuids.has(key)) serviceUuids.set(key, uuid)
      })
      deviceToEmit = {
        ...scanDev,
        name: scanDev.name.trim() ? scanDev.name : previous.name,
        localName: scanDev.localName.trim() ? scanDev.localName : previous.localName,
        advertisData: scanDev.advertisData.byteLength > 0 ? scanDev.advertisData : previous.advertisData,
        advertisServiceUUIDs: Array.from(serviceUuids.values()),
        connectable: scanDev.connectable || previous.connectable,
      }
      this.devices[idx] = deviceToEmit
    } else {
      this.devices.push(deviceToEmit)
    }

    for (const cb of this.callbacks) {
      cb(deviceToEmit)
    }
  }

  private matchesFilter(scanDev: ScanDevice): boolean {
    const f = this.currentFilter
    if (f?.nameContains) {
      const target = f.nameContains.toLowerCase()
      const ln = (scanDev.localName || '').toLowerCase()
      const nm = (scanDev.name || '').toLowerCase()
      if (!ln.includes(target) && !nm.includes(target)) return false
    }
    // deviceId 用精确匹配（子串匹配会误匹配）
    if (f?.deviceId && scanDev.deviceId !== f.deviceId) return false
    // services 过滤：设备广播的服务 UUID 必须包含所有指定 UUID（大小写不敏感）
    if (f?.services && f.services.length > 0) {
      const devUuids = scanDev.advertisServiceUUIDs.map(u => u.toUpperCase())
      if (!f.services.every(s => devUuids.includes(s.toUpperCase()))) return false
    }
    // connectable 过滤
    if (f?.connectable !== undefined && scanDev.connectable !== f.connectable) return false
    return true
  }

  /** 获取已发现设备列表 */
  getDevices(): ScanDevice[] {
    // 按 RSSI 降序排列
    return [...this.devices].sort((a, b) => b.RSSI - a.RSSI)
  }
}

export { BleScanner }
