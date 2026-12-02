/**
 * @file ble-core.ts
 * @brief 蓝牙适配器生命周期管理（单例）
 * @date 2026-06-30
 */

import { parsePrivacyBanHint } from './ble-errors'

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

  constructor() {
    // 构造时即挂接状态监听：蓝牙未开启时 openBluetoothAdapter 会失败，
    // 必须先能收到“用户开启蓝牙”事件，上层才能自动恢复
    this.attachAdapterStateHandler()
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

    // 隐私授权（尽力而为）：微信要求使用蓝牙等隐私接口前征得用户同意。
    // 未开启隐私检查的基础库会直接成功；失败也继续，由 openBluetoothAdapter
    // 的失败信息给出具体原因（未声明蓝牙时会被平台封禁）。
    await this.ensurePrivacyAuthorized()

    await new Promise<void>((resolve, reject) => {
      wx.openBluetoothAdapter({
        success: () => {
          this.initialized = true
          resolve()
        },
        fail: (res) => {
          // 隐私未声明时微信直接封禁蓝牙接口（errCode 为 undefined），
          // 与手机蓝牙开关无关，给出可操作的排查提示
          const privacyHint = parsePrivacyBanHint(res.errMsg)
          const message = privacyHint
            ? `蓝牙不可用：${privacyHint}`
            : `蓝牙初始化失败: ${res.errMsg} (错误码: ${res.errCode})`
          // 保留 errCode：上层按 10001（蓝牙未开）/10000（未初始化）做自动恢复
          const err = new Error(message) as Error & { errCode: number }
          err.errCode = res.errCode
          reject(err)
        }
      })
    })

    // 重新挂接状态监听（openBluetoothAdapter 在部分 Android 机型会清掉已注册监听）
    this.attachAdapterStateHandler()
  }

  /** 请求隐私授权（尽力而为，失败或超时都不阻断后续流程） */
  private ensurePrivacyAuthorized(): Promise<void> {
    const requirePrivacyAuthorize = (wx as any).requirePrivacyAuthorize
    if (typeof requirePrivacyAuthorize !== 'function') return Promise.resolve()
    return new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        resolve()
      }
      // 异常基础库可能同步抛错或回调不返回，兜底超时避免初始化永久挂起
      setTimeout(finish, 15000)
      try {
        requirePrivacyAuthorize({
          success: finish,
          // 用户拒绝或基础库不支持时继续，调用方会拿到 openBluetoothAdapter 的真实错误
          fail: finish,
        })
      } catch (_e) {
        finish()
      }
    })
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

  /** 挂接适配器状态监听（先移除旧监听，防止重复注册） */
  private attachAdapterStateHandler(): void {
    if (!this.adapterStateHandler) {
      this.adapterStateHandler = (res) => {
        if (!res.available) {
          this.initialized = false
        }
        for (const cb of this.stateListeners) {
          cb(res.available)
        }
      }
    }
    ;(wx.offBluetoothAdapterStateChange as any)(this.adapterStateHandler)
    wx.onBluetoothAdapterStateChange(this.adapterStateHandler)
  }
}

export { BleCore, AdapterState, StateChangeCallback }
