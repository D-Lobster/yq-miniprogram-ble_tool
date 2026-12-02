/**
 * @file common/framework/scan-session.ts
 * @brief 扫描会话 — 封装 BleScanner，提供统一状态机 + ToolScanFilter 集成
 *
 *   每个工具页面创建自己的 ScanSession，获得：
 *   - 统一三态：idle → scanning → stopped
 *   - 从 ToolManifest.scanFilter 自动生成 BleScanner 过滤参数
 *   - 停止原因内建处理（超时 toast / 手动停止）
 *   - 页面只需监听 onDeviceFound + onStateChange
 *
 * @date 2026-07-01
 */

import { BleScanner, ScanDevice } from '../ble/ble-scanner'
import { BleCore } from '../ble/ble-core'
import { ToolScanFilter } from './tool-types'

/** 扫描会话状态 */
export const ScanSessionState = {
  IDLE: 'idle',
  SCANNING: 'scanning',
  STOPPED: 'stopped',
} as const

/** 扫描会话状态字面量类型 */
export type ScanSessionState = (typeof ScanSessionState)[keyof typeof ScanSessionState]

/** 停止原因 */
export type StopReason = 'timeout' | 'manual'

export interface ScanStartOptions {
  /** 来自 ToolManifest.scanFilter 的过滤条件 */
  filter?: ToolScanFilter
  /** 自动停止秒数，默认 15 */
  timeout?: number
  /** 回调节流毫秒数，0=不节流（默认），推荐 300 */
  throttleMs?: number
}

/**
 * 扫描会话 — 一次扫描生命周期。
 *
 * 除基础三态外，还支持：蓝牙未开启（10001）/未初始化（10000）导致启动失败时，
 * 挂起一次性监听，用户开启蓝牙后自动按原参数重扫，无需回到页面手动点击。
 *
 * 用法：
 *   const session = new ScanSession()
 *   session.onDeviceFound = (d) => { ... }
 *   session.onStateChange = (state, reason) => { ... }
 *   await session.start({ filter: tool.manifest.scanFilter })
 *   await session.start({ timeout: 15, throttleMs: 300 })  // 无过滤 + 节流
 *   await session.stop()
 */
export class ScanSession {
  private scanner: BleScanner
  private _state: ScanSessionState = ScanSessionState.IDLE
  private _stopReason: StopReason = 'manual'
  private _throttleTimer: ReturnType<typeof setTimeout> | null = null
  private _throttleMs = 0
  private _throttleDevice: ScanDevice | null = null
  private _runId = 0
  /** 蓝牙关闭时挂起的自动重扫监听（用户开蓝牙后触发一次） */
  private _adapterRetryHandler: ((available: boolean) => void) | null = null

  /** 设备发现回调 */
  onDeviceFound: ((device: ScanDevice) => void) | null = null

  /** 状态变更回调 */
  onStateChange: ((state: ScanSessionState, reason?: StopReason) => void) | null = null

  constructor() {
    this.scanner = new BleScanner()

    // 转发设备发现（带可选节流）
    this.scanner.onDeviceFound((device: ScanDevice) => {
      if (this._throttleMs > 0) {
        // 节流模式：合并快速连续的设备发现事件，跟踪最新设备
        this._throttleDevice = device
        if (this._throttleTimer) return
        this._throttleTimer = setTimeout(() => {
          this._throttleTimer = null
          const d = this._throttleDevice
          this._throttleDevice = null
          if (d && this.onDeviceFound) {
            try { this.onDeviceFound(d) } catch (_e) { /* ignore */ }
          }
        }, this._throttleMs)
        return
      }

      if (this.onDeviceFound) {
        try { this.onDeviceFound(device) } catch (_e) { /* 忽略回调异常 */ }
      }
    })

    // 转发停止事件 → 状态变更
    this.scanner.onStop((reason: StopReason) => {
      this._state = ScanSessionState.STOPPED
      this._stopReason = reason
      if (this.onStateChange) {
        try { this.onStateChange(this._state, reason) } catch (_e) { /* 忽略回调异常 */ }
      }
    })
  }

  /** 当前状态 */
  get state(): ScanSessionState {
    return this._state
  }

  /** 上次停止原因 */
  get stopReason(): StopReason {
    return this._stopReason
  }

  /** 启动扫描 */
  async start(options: ScanStartOptions = {}): Promise<void> {
    this.clearAdapterRetry()

    if (this._state === ScanSessionState.SCANNING) {
      const stopped = await this.stop()
      if (!stopped) throw new Error('无法停止上一轮蓝牙扫描，请稍后重试')
    }

    const runId = this._runId + 1
    this._runId = runId
    const { filter, timeout = 15, throttleMs = 0 } = options
    this._throttleMs = throttleMs

    const scanFilter = filter
      ? {
          nameContains: filter.nameContains,
          services: filter.services,
          connectable: filter.connectable,
          timeout,
        }
      : { timeout }

    try {
      await this.scanner.start(scanFilter)
    } catch (e) {
      if (runId !== this._runId) return
      this._state = ScanSessionState.IDLE
      if (this.onStateChange) {
        try { this.onStateChange(this._state) } catch (_e) { /* ignore */ }
      }
      // 蓝牙未开启/未初始化时挂自动重扫，用户开蓝牙后无需手动点击
      this.scheduleAdapterRetry(options, e)
      throw e
    }

    if (runId !== this._runId) {
      await this.scanner.stop()
      return
    }

    this._state = ScanSessionState.SCANNING
    if (this.onStateChange) {
      try { this.onStateChange(this._state) } catch (_e) { /* ignore */ }
    }
  }

  /** 停止扫描，返回系统是否确认停止 */
  async stop(): Promise<boolean> {
    this.clearAdapterRetry()
    this._runId += 1
    if (this._throttleTimer) { clearTimeout(this._throttleTimer); this._throttleTimer = null }
    if (this._state !== ScanSessionState.SCANNING) return true
    const stopped = await this.scanner.stop()
    if (!stopped) return false
    // 兜底：确保状态已置为 STOPPED（BleScanner.onStop 回调也会设置）
    if ((this._state as ScanSessionState) !== ScanSessionState.STOPPED) {
      this._state = ScanSessionState.STOPPED
      if (this.onStateChange) {
        try { this.onStateChange(this._state) } catch (_e) { /* ignore */ }
      }
    }
    return true
  }

  /** 系统扫描已停止（超时、蓝牙关闭或外部停止），同步会话。 */
  reconcileStopped(): void {
    if (this._state !== ScanSessionState.SCANNING) return
    if (this._throttleTimer) { clearTimeout(this._throttleTimer); this._throttleTimer = null }
    this._throttleDevice = null
    this.scanner.reconcileStopped()
    if ((this._state as ScanSessionState) !== ScanSessionState.STOPPED) {
      this._state = ScanSessionState.STOPPED
      this.onStateChange?.(this._state, 'manual')
    }
  }

  /** 获取已发现设备列表（按 RSSI 降序） */
  getDevices(): ScanDevice[] {
    return this.scanner.getDevices()
  }

  /** 销毁会话，释放资源 */
  destroy(): void {
    this.clearAdapterRetry()
    if (this._throttleTimer) { clearTimeout(this._throttleTimer); this._throttleTimer = null }
    this.onDeviceFound = null
    this.onStateChange = null
    this._runId += 1
    this.scanner.destroy()
    this._state = ScanSessionState.STOPPED
  }

  /**
   * 蓝牙适配器不可用（10001 蓝牙未开启 / 10000 未初始化）时挂一次性监听：
   * 用户开启蓝牙后按原参数自动重扫；手动重扫、停止或销毁会话时取消
   */
  private scheduleAdapterRetry(options: ScanStartOptions, e: unknown): void {
    const code = (e as { errCode?: number })?.errCode
    if (code !== 10001 && code !== 10000) return
    if (this._adapterRetryHandler) return

    const runId = this._runId
    const core = BleCore.getInstance()
    this._adapterRetryHandler = (available: boolean) => {
      if (!available) return
      if (runId !== this._runId) { this.clearAdapterRetry(); return }
      this.clearAdapterRetry()
      this.start(options).catch(() => { /* 首次失败已通知页面，自动重试失败不再打扰 */ })
    }
    core.onStateChange(this._adapterRetryHandler)

    // 竞态兜底：监听注册完成前蓝牙可能刚被用户打开
    core.getState()
      .then((state) => {
        if (state.available && this._adapterRetryHandler) this._adapterRetryHandler(true)
      })
      .catch(() => { /* 状态不可读时等待下一次状态变化 */ })
  }

  /** 取消挂起的自动重扫监听 */
  private clearAdapterRetry(): void {
    if (!this._adapterRetryHandler) return
    BleCore.getInstance().offStateChange(this._adapterRetryHandler)
    this._adapterRetryHandler = null
  }
}
