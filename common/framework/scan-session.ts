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

  /** 获取已发现设备列表（按 RSSI 降序） */
  getDevices(): ScanDevice[] {
    return this.scanner.getDevices()
  }

  /** 销毁会话，释放资源 */
  destroy(): void {
    if (this._throttleTimer) { clearTimeout(this._throttleTimer); this._throttleTimer = null }
    this.onDeviceFound = null
    this.onStateChange = null
    this._runId += 1
    this.scanner.destroy()
    this._state = ScanSessionState.STOPPED
  }
}
