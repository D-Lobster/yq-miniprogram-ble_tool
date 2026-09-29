/**
 * @file ble-core.ts
 * @brief 蓝牙适配器生命周期管理（单例）
 * @date 2026-06-30
 */

interface AdapterState {
  available: boolean
  discovering: boolean
}

type StateChangeCallback = (available: boolean) => void

class BleCore {
  private static instance: BleCore
  private initialized = false
  private stateListeners: StateChangeCallback[] = []
  private adapterStateHandler: ((res: WechatMiniprogram.OnBluetoothAdapterStateChangeListenerResult) => void) | null = null

  static getInstance(): BleCore {
    if (!BleCore.instance) {
      BleCore.instance = new BleCore()
    }
    return BleCore.instance
  }

  /** 初始化蓝牙适配器 */
  async init(): Promise<void> {
    if (this.initialized) {
      try {
        const state = await this.getState()
        if (state.available) return
      } catch {
        // 适配器状态不可读时重新初始化
      }
      this.initialized = false
    }

    await new Promise<void>((resolve, reject) => {
      wx.openBluetoothAdapter({
        success: () => {
          this.initialized = true
          resolve()
        },
        fail: (res) => {
          reject(new Error(`蓝牙初始化失败: ${res.errMsg} (错误码: ${res.errCode})`))
        }
      })
    })

    // 监听适配器状态变化（先移除旧监听，防止重复注册）
    if (this.adapterStateHandler) {
      ;(wx.offBluetoothAdapterStateChange as any)(this.adapterStateHandler)
    }
    this.adapterStateHandler = (res) => {
      if (!res.available) {
        this.initialized = false
      }
      for (const cb of this.stateListeners) {
        cb(res.available)
      }
    }
    wx.onBluetoothAdapterStateChange(this.adapterStateHandler)
  }

  /** 获取适配器状态 */
  async getState(): Promise<AdapterState> {
    return new Promise<AdapterState>((resolve, reject) => {
      wx.getBluetoothAdapterState({
        success: (res) => {
          resolve({
            available: res.available,
            discovering: res.discovering,
          })
        },
        fail: (res) => {
          reject(new Error(`获取蓝牙状态失败: ${res.errMsg}`))
        }
      })
    })
  }

  /** 监听适配器状态变化（同一回调不会重复注册） */
  onStateChange(cb: StateChangeCallback): void {
    if (!this.stateListeners.includes(cb)) {
      this.stateListeners.push(cb)
    }
  }

  /** 移除状态监听 */
  offStateChange(cb: StateChangeCallback): void {
    const idx = this.stateListeners.indexOf(cb)
    if (idx !== -1) this.stateListeners.splice(idx, 1)
  }

  /** 关闭蓝牙适配器 */
  async close(): Promise<void> {
    if (!this.initialized) return

    // 移除适配器状态监听，防止已注册的回调在 close 后仍触发
    if (this.adapterStateHandler) {
      ;(wx.offBluetoothAdapterStateChange as any)(this.adapterStateHandler)
      this.adapterStateHandler = null
    }
    this.stateListeners = []

    return new Promise<void>((resolve) => {
      wx.closeBluetoothAdapter({
        success: () => {
          this.initialized = false
          resolve()
        },
        fail: () => {
          // 忽略关闭失败
          this.initialized = false
          resolve()
        }
      })
    })
  }

  /** 检查是否已初始化 */
  isReady(): boolean {
    return this.initialized
  }
}

export { BleCore, AdapterState, StateChangeCallback }
