/**
 * @file ota-session.ts
 * @brief OTA 会话状态机 — START_RSP/INTEGRITY_RSP 由 Notify 驱动，sector ACK 由 read() 返回
 * @date 2026-06-30
 */

import { BleConnector } from '../common/ble/ble-connector'
import {
  OTA_SRV_UUID, OTA_CTRL_CHR, OTA_DATA_CHR, SECTOR_SIZE,
  buildStartReq, buildDigest, buildSignature, buildNewSector,
  buildIntegrityCheck, buildFinish, buildFinishFlags, buildSegment,
  parseAckBitmap, isStartRspOk, isIntegrityRspOk,
  sha256sum,
} from './ota-core'
import { isAndroidPlatform } from '../common/utils/platform'

// ====== 状态枚举 ======

export const SessionState = {
  IDLE: 0, CONNECTING: 1, CONNECTED: 2, AUTHING: 3, STARTING: 4,
  TRANSFERRING: 5, VERIFYING: 6, FINISHING: 7, DONE: 8, ERROR: 9,
} as const

export type SessionState = (typeof SessionState)[keyof typeof SessionState]

// ====== 配置接口 ======

export interface OtaConfig {
  deviceId: string
  otaAddr: number
  backupAddr: number
  bootAddr: number
  firmware: ArrayBuffer
  signature?: ArrayBuffer
  mtu: number
  autoReboot: boolean
}

// ====== 回调类型 ======

export interface OtaCallbacks {
  onProgress: (percent: number, statusText: string) => void
  onDone: () => void
  onError: (error: Error) => void
}

// ====== 会话类 ======

export class OtaSession {
  private state: SessionState = SessionState.IDLE
  private connector: BleConnector
  private config: OtaConfig | null = null
  private segMaxSize = 20
  private sectorIndex = 0
  private sectorCount = 0
  private callbacks: OtaCallbacks
  /** 回调驱动超时（doStart/doVerify 等待 Notify 响应时使用）。
   *  与 withTimeout() 互补：waitTimer 用于"发送指令后等 Notify 回调"的异步间隙，
   *  withTimeout() 用于 Promise 返回值超时。两者处于不同阶段，不重叠。 */
  private waitTimer: number | null = null
  private dataWriteType: 'write' | 'writeNoResponse' = 'write'
  private dataWriteDelayMs = 0
  /** 最大写入重试次数 */
  private readonly MAX_WRITE_RETRIES = 3

  // Notify 回调引用（防止 session 重用导致 handler 堆积或被异步断开误清）
  private notifyHandler: ((charId: string, data: ArrayBuffer) => void) | null = null

  // 超时常量（毫秒）
  private readonly START_RSP_TIMEOUT = 10000   // 等待 START_RSP
  private readonly SECTOR_ACK_TIMEOUT = 10000   // 等待 sector ACK (read)
  private readonly INTEGRITY_RSP_TIMEOUT = 15000 // 等待 INTEGRITY_RSP (可能需校验)

  constructor(connector: BleConnector, callbacks: OtaCallbacks) {
    this.connector = connector
    this.callbacks = callbacks
  }

  getState(): SessionState { return this.state }

  /** 安全获取 config，未初始化时抛明确错误（替代裸 this.config!） */
  private get configOrThrow(): OtaConfig {
    if (!this.config) throw new Error('OtaSession 未初始化：请先调用 start()')
    return this.config
  }

  // ====== 外部 API ======

  async start(config: OtaConfig): Promise<void> {
    this.config = config
    this.sectorCount = Math.ceil(config.firmware.byteLength / SECTOR_SIZE)
    this.sectorIndex = 0

    try {
      await this.doConnect()
      await this.doNegotiate()
      await this.doAuth()
      await this.doStart()
      // doStart 发送 START_REQ 后等待 Notify 驱动的 START_RSP
      // continueAfterStartRsp 由 handleCtrlNotify 调用，驱动后续流程
    } catch (e) {
      this.fail(e as Error)
    }
  }

  async abort(): Promise<void> {
    this.clearWaitTimer()
    this.state = SessionState.ERROR
    if (this.notifyHandler) {
      this.connector.offNotify(this.notifyHandler)
      this.notifyHandler = null
    }
    await this.connector.disconnect().catch(() => {})
  }

  // ====== Notify 驱动回调（由 doNegotiate 自注册，仅处理 CTRL_CHR 事件） ======

  /** 处理 CTRL_CHR Notify 数据（START_RSP / INTEGRITY_RSP）
   *  @note DATA_CHR sector ACK 由 doSectorTransfer 内 read() 返回，不经过此方法 */
  private async handleCtrlNotify(data: ArrayBuffer): Promise<void> {
    const resp = new Uint8Array(data)

    try {
      switch (this.state) {
        case SessionState.STARTING:
          await this.continueAfterStartRsp(resp)
          break
        case SessionState.VERIFYING:
          await this.continueAfterVerifyRsp(resp)
          break
        // TRANSFERRING 不在此处理：sector ACK 经 read() 返回
      }
    } catch (e) {
      this.fail(e as Error)
    }
  }

  // ====== 内部步骤 ======

  private async doConnect(): Promise<void> {
    this.state = SessionState.CONNECTING
    this.callbacks.onProgress(0, '正在连接设备...')
    await this.connector.connect(this.config!.deviceId)
    // Android 上尝试请求短连接间隔（不一定支持，见 requestHighConnectionPriority 注）
    await this.connector.requestHighConnectionPriority()
  }

  private async doNegotiate(): Promise<void> {
    this.state = SessionState.CONNECTED
    this.callbacks.onProgress(4, '正在验证 OTA 服务...')
    await this.validateOtaProfile()

    this.callbacks.onProgress(5, '协商 MTU...')
    const packetPayloadSize = await this.connector.setMtu(this.config!.mtu)
    // DATA 包格式为 [segmentIndex:1][data:N]，固件数据长度必须扣除 1 字节段号。
    this.segMaxSize = packetPayloadSize - 1
    if (this.segMaxSize < 1) {
      throw new Error(`MTU payload过小: ${packetPayloadSize}`)
    }

    // 先注册 JS 层 handler，再激活 BLE 层订阅 — 防止设备快速响应时通知丢失
    if (this.notifyHandler) {
      this.connector.offNotify(this.notifyHandler)
    }
    this.notifyHandler = (_charId: string, data: ArrayBuffer) => {
      this.handleCtrlNotify(data).catch(() => { /* 防止未捕获 rejection */ })
    }
    this.connector.onNotify(this.notifyHandler)
    await this.connector.subscribeNotify(OTA_SRV_UUID, OTA_CTRL_CHR)
  }

  private async validateOtaProfile(): Promise<void> {
    const service = await this.connector.findService(OTA_SRV_UUID)
    if (!service) {
      throw new Error('设备不支持 OTA 服务')
    }

    const ctrl = service.characteristics.find(c =>
      c.uuid.toUpperCase() === OTA_CTRL_CHR.toUpperCase()
    )
    const data = service.characteristics.find(c =>
      c.uuid.toUpperCase() === OTA_DATA_CHR.toUpperCase()
    )

    if (!ctrl) throw new Error('设备缺少 OTA 控制特征')
    if (!data) throw new Error('设备缺少 OTA 数据特征')

    const ctrlCanWrite = ctrl.properties.write || ctrl.properties.writeDefault || ctrl.properties.writeNoResponse
    if (!ctrlCanWrite || !(ctrl.properties.notify || ctrl.properties.indicate)) {
      throw new Error('OTA 控制特征属性不支持')
    }
    if (!data.properties.read) {
      throw new Error('OTA 数据特征不支持 ACK 读取')
    }
    if (!(data.properties.write || data.properties.writeDefault || data.properties.writeNoResponse)) {
      throw new Error('OTA 数据特征不支持写入')
    }

    // Android 优先用 write（带响应确认），天然背压防止 BLE 栈溢出（10008）。
    // 仅当特征不支持 write 时才回退到 writeNoResponse。
    if (isAndroidPlatform() && (data.properties.write || data.properties.writeDefault)) {
      this.dataWriteType = 'write'
    } else {
      this.dataWriteType = data.properties.writeNoResponse ? 'writeNoResponse' : 'write'
    }
    // writeNoResponse 模式用 50ms 间隔（20ms 在默认 30-50ms 连接间隔下仍会溢出）
    this.dataWriteDelayMs = this.dataWriteType === 'writeNoResponse' ? 50 : 0
  }

  private async doAuth(): Promise<void> {
    this.state = SessionState.AUTHING

    if (this.config!.signature && this.config!.signature.byteLength > 0) {
      this.callbacks.onProgress(8, '发送签名...')
      const sigPkts = buildSignature(new Uint8Array(this.config!.signature))
      for (const pkt of sigPkts) {
        await this.writeWithRetry(OTA_SRV_UUID, OTA_CTRL_CHR, pkt, 'write')
      }
    }

    this.callbacks.onProgress(10, '发送固件摘要...')
    const hash = sha256sum(this.config!.firmware)
    const digestPkts = buildDigest(hash)
    for (const pkt of digestPkts) {
      await this.writeWithRetry(OTA_SRV_UUID, OTA_CTRL_CHR, pkt, 'write')
    }
  }

  private async doStart(): Promise<void> {
    this.state = SessionState.STARTING
    this.callbacks.onProgress(12, '正在等待设备允许升级...')

    // 设置 START_RSP 超时
    this.waitTimer = setTimeout(() => {
      this.fail(new Error('等待设备 START_RSP 超时'))
    }, this.START_RSP_TIMEOUT) as unknown as number

    const startCmd = buildStartReq(
      this.config!.backupAddr,
      this.config!.firmware.byteLength,
      this.segMaxSize,
    )
    await this.writeWithRetry(OTA_SRV_UUID, OTA_CTRL_CHR, startCmd, 'write')
    // 等待 Notify → START_RSP → handleCtrlNotify → continueAfterStartRsp
  }

  private async continueAfterStartRsp(resp: Uint8Array): Promise<void> {
    this.clearWaitTimer()
    if (!isStartRspOk(resp)) {
      throw new Error('设备拒绝开始请求')
    }
    await this.doSectorTransfer()
  }

  /** 迭代传输所有扇区（while 避免递归内存堆积） */
  private async doSectorTransfer(): Promise<void> {
    this.state = SessionState.TRANSFERRING

    while (this.sectorIndex < this.sectorCount) {
      const pct = 15 + Math.floor(80 * ((this.sectorIndex + 1) / this.sectorCount))
      this.callbacks.onProgress(pct, `正在传输第 ${this.sectorIndex + 1}/${this.sectorCount} 扇区`)

      // 发送 NEW_SECTOR（带 10008 重试）
      const nsCmd = buildNewSector(this.sectorIndex)
      await this.writeWithRetry(OTA_SRV_UUID, OTA_CTRL_CHR, nsCmd, 'write')

      // 分包发送当前扇区数据（零拷贝视图）
      const start = SECTOR_SIZE * this.sectorIndex
      const end = Math.min(start + SECTOR_SIZE, this.config!.firmware.byteLength)
      const sectorData = new Uint8Array(this.config!.firmware, start, end - start)
      const segmentCount = Math.ceil(sectorData.length / this.segMaxSize)
      if (segmentCount > 0x100) {
        throw new Error(`MTU payload过小，单扇区分包数超限: ${segmentCount}`)
      }

      for (let segIdx = 0; segIdx < segmentCount; segIdx++) {
        const segStart = this.segMaxSize * segIdx
        const segEnd = Math.min(segStart + this.segMaxSize, sectorData.length)
        const segData = new Uint8Array(sectorData.buffer, sectorData.byteOffset + segStart, segEnd - segStart)
        const segCmd = buildSegment(segIdx, segData)

        await this.writeWithRetry(OTA_SRV_UUID, OTA_DATA_CHR, segCmd)
        await this.delayAfterDataWrite()
      }

      // 通过 read() 读回 DATA_CHR 上的 ACK
      const ackBuf = await this.connector.read(OTA_SRV_UUID, OTA_DATA_CHR, this.SECTOR_ACK_TIMEOUT)
      const ackBytes = new Uint8Array(ackBuf)

      const sectorLength = Math.min(
        SECTOR_SIZE,
        this.config!.firmware.byteLength - this.sectorIndex * SECTOR_SIZE,
      )
      const expectedSegments = Math.ceil(sectorLength / this.segMaxSize)
      const ok = parseAckBitmap(ackBytes, expectedSegments)
      if (!ok) {
        throw new Error(`扇区 ${this.sectorIndex} 校验失败 (NAK)`)
      }

      this.sectorIndex++
    }

    await this.doVerify()
  }

  private async doVerify(): Promise<void> {
    this.state = SessionState.VERIFYING
    this.callbacks.onProgress(95, '正在等待设备校验...')

    // 设置 INTEGRITY_RSP 超时
    this.waitTimer = setTimeout(() => {
      this.fail(new Error('等待设备 INTEGRITY_RSP 超时'))
    }, this.INTEGRITY_RSP_TIMEOUT) as unknown as number

    const cmd = buildIntegrityCheck()
    await this.writeWithRetry(OTA_SRV_UUID, OTA_CTRL_CHR, cmd, 'write')
    // 等待 Notify → INTEGRITY_RSP → handleCtrlNotify → continueAfterVerifyRsp
  }

  private async continueAfterVerifyRsp(resp: Uint8Array): Promise<void> {
    this.clearWaitTimer()
    if (!isIntegrityRspOk(resp)) {
      throw new Error('完整性校验失败')
    }
    await this.doFinish()
  }

  private async doFinish(): Promise<void> {
    this.state = SessionState.FINISHING
    this.callbacks.onProgress(98, '正在发送完成指令...')

    const flags = buildFinishFlags(
      this.config!.firmware.byteLength, this.config!.autoReboot,
    )

    const cmd = buildFinish(
      flags, this.config!.backupAddr, this.config!.otaAddr, this.config!.bootAddr,
    )

    // 发送 FINISH 指令，带 3s 超时。
    // 若 autoReboot 为 true，芯片收到指令后可能立即重启导致连接断开，
    // write 或 disconnect 报错/超时属于预期行为，不应判为失败。
    let finishSent = false
    try {
      await this.withTimeout(
        this.connector.write(OTA_SRV_UUID, OTA_CTRL_CHR, cmd),
        3000,
        '发送完成指令超时',
      )
      finishSent = true
    } catch (e) {
      // autoReboot=false → 正常传播异常
      // autoReboot=true → 设备复位断连属预期行为，吞异常继续断开连接
      if (!this.config!.autoReboot) throw e
    }

    // 断开连接，带 3s 超时
    try {
      await this.withTimeout(
        this.connector.disconnect(),
        3000,
        '断开连接超时',
      )
    } catch (e) {
      if (!finishSent && !this.config!.autoReboot) throw e
    }

    // OTA 完成：注销通知回调，防止内存泄漏
    if (this.notifyHandler) {
      this.connector.offNotify(this.notifyHandler)
      this.notifyHandler = null
    }

    // FINISH 未送达：autoReboot=true 时设备复位断连属预期行为，不应报错；
    // autoReboot=false 时说明设备状态不确定。
    if (!finishSent && !this.config!.autoReboot) {
      throw new Error('OTA 完成指令发送失败，设备可能处于不确定状态')
    }

    this.callbacks.onProgress(100, '完成')
    this.state = SessionState.DONE
    this.callbacks.onDone()
  }

  /** Promise 超时包装（参考 ts-ble-ota waitAsync） */
  private withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    })
    return Promise.race([promise, timeout]).finally(() => {
      if (timer !== null) clearTimeout(timer)
    })
  }

  /** 清除等待定时器 */
  private clearWaitTimer(): void {
    if (this.waitTimer) {
      clearTimeout(this.waitTimer)
      this.waitTimer = null
    }
  }

  /** 带重试的写入（应对 Android BLE 协议栈偶发 10008 错误） */
  private async writeWithRetry(
    serviceId: string,
    charId: string,
    data: ArrayBuffer,
    writeType?: 'write' | 'writeNoResponse',
  ): Promise<void> {
    const wType = writeType ?? this.dataWriteType
    for (let retry = 0; retry < this.MAX_WRITE_RETRIES; retry++) {
      try {
        await this.connector.write(serviceId, charId, data, wType)
        return
      } catch (err: any) {
        // 仅重试 10008（蓝牙栈溢出），其他错误（如断开连接）立即抛出
        if (err.code !== 10008) throw err
        if (retry >= this.MAX_WRITE_RETRIES - 1) {
          throw new Error(`OTA 数据写入失败（已重试 ${this.MAX_WRITE_RETRIES} 次）: ${err.message}`)
        }
        // 退避：500ms → 1000ms，BLE 协议栈崩溃后需足够时间恢复
        await new Promise(r => setTimeout(r, 500 * Math.pow(2, retry)))
      }
    }
  }

  /** 写入后微延迟，防止 BLE 协议栈写入过速。writeNoResponse 模式 20ms，write 模式无需延迟 */
  private async delayAfterDataWrite(): Promise<void> {
    if (this.dataWriteDelayMs <= 0) return
    await new Promise<void>((resolve) => {
      setTimeout(resolve, this.dataWriteDelayMs)
    })
  }

  /** 统一的失败处理：通知回调 + 断开连接 */
  private async fail(err: Error): Promise<void> {
    this.clearWaitTimer()
    if (this.state === SessionState.ERROR) return // 避免重复处理
    this.state = SessionState.ERROR
    this.callbacks.onError(err)
    if (this.notifyHandler) {
      this.connector.offNotify(this.notifyHandler)
      this.notifyHandler = null
    }
    await this.connector.disconnect().catch(() => {})
  }
}
