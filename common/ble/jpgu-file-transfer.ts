/**
 * @file common/ble/jpgu-file-transfer.ts
 * @brief BLE 文件传输引擎 — 基于 JPGU 帧协议
 *
 * 协议规范见 docs/JPGU_FILE_TRANSFER_PROTOCOL.md（芯片无关的纯协议）。
 * 承载通道沿用 BLE GATT：写 0xFE61 下发（Write / Write No Response），
 * 订阅 0xFE62 Notify 接收 13B ACK/NACK。
 *
 * 设计要点：
 * - 下行帧可被任意拆成多段 BLE 写（字节流模型，接收端按帧重组），
 *   本引擎按协商后的 ATT 负载切片，单个 DATA 帧尽量一次写完。
 * - 每帧等待 13B ACK/NACK 后再发下一帧；CRC/TIMEOUT/SEQ/OFFSET 自动重发
 *   （接收端对重传帧做 offset 幂等去重），FS_WRITE/FILE_CRC/PARAM/STORAGE_FULL 终止。
 * - CRC16-CCITT-FALSE（poly 0x1021, init 0xFFFF）校验帧尾 2 字节之前的内容，
 *   追加为小端 2 字节；CRC32 用 zlib 反射多项式校验整个文件。
 * - 无 malloc：分片视图 + 精确尺寸的 ArrayBuffer。
 *
 * 状态: 帧格式/状态码已对照 JPGU 接收端固件逐字节核对；本 TypeScript 引擎
 * 为新建实现，需与支持 JPGU 的接收端（透传桥 + MCU）真机联调后定为已验证。
 *
 * @date 2026-09-09
 */

import { BleConnector } from './ble-connector'
import { isAndroidPlatform } from '../utils/platform'

// ── GATT 常量（透传桥通道，与固件服务表一致）──
const WRITE_UUID = '0000FE61-0000-1000-8000-00805F9B34FB'
const NOTIFY_UUID = '0000FE62-0000-1000-8000-00805F9B34FB'
const SERVICE_UUID = '0000FE60-0000-1000-8000-00805F9B34FB'

// ── 帧常量 ──
const MAGIC = [0x4A, 0x50, 0x47, 0x55] // "JPGU"
const VERSION = 0x01

const CMD_START = 0x01
const CMD_DATA = 0x02
const CMD_END = 0x03
const CMD_FORMAT = 0x04
const CMD_ACK = 0x80
const CMD_NACK = 0x81

// ACK/NACK 状态码（协议文档）
const ST_OK = 0
const ST_CRC = 1
const ST_SEQ = 2
const ST_OFFSET = 3
const ST_FS_WRITE = 4
const ST_FILE_CRC = 5
const ST_PARAM = 6
const ST_TIMEOUT = 7
const ST_STORAGE_FULL = 8

const STATUS_TEXT: Record<number, string> = {
  [ST_OK]: '成功',
  [ST_CRC]: 'CRC 校验失败',
  [ST_SEQ]: '序号/缺口',
  [ST_OFFSET]: '偏移错误',
  [ST_FS_WRITE]: '存储写入失败',
  [ST_FILE_CRC]: '整文件 CRC32 不匹配',
  [ST_PARAM]: '参数错误',
  [ST_TIMEOUT]: '接收超时',
  [ST_STORAGE_FULL]: '存储已满',
}

// 帧固定开销: DATA = 头18 + 载荷 + crc2
const DATA_FIXED_OVERHEAD = 20
/**
 * 单帧 DATA 载荷上限 = 240B。
 *
 * 必须与接收端（TS8001 固件 APP/modules/img_recv.c）的缓冲上限一致：
 *   static uint8_t s_stage_buf[256];      // 注释即「最大 DATA 载荷 240B + 余量」
 *   if (payload_len > sizeof(s_stage_buf)) → NACK PARAM(6)（致命码，不重试）
 * 固件内的自检分片 IMG_STORE_SELFTEST_CHUNK 也取 240（"与 JPGU 实际 DATA 载荷同尺寸"）。
 *
 * 注意：这里**不能**沿用 TD1601 接收端的 299B（那是 320B 帧缓冲的产物）。
 * 一旦超过 256B，TS8001 会在第一帧 DATA 就回 PARAM(6) 直接终止传输。
 */
const MAX_CHUNK_SIZE = 240
// ATT 负载极小（MTU=23）时的保底分片，避免 payload=0 死循环
const MIN_CHUNK_SIZE = 16
/** 单次 BLE 写入的下限（ATT 默认 MTU 23 - 3 = 20B），也是读取 MTU 失败时的退路 */
const MIN_WRITE_SIZE = 20

// 传输参数
/**
 * MTU 目标值取 247（ATT payload = 244）。
 *
 * 依据 ESP32C3_PROTOCOL_MIGRATION_GUIDE.md §4.4 / §15：`BLE MTU | 247`，
 * 是该协议已验证配置。配合 MAX_CHUNK_SIZE 得到单帧 18+224+2 = 244B，
 * 恰好一次 BLE 写入装下一整帧（与固件/文档的「一帧一写」设计一致）。
 *
 * 注意：即便把目标抬到 500，MAX_CHUNK_SIZE=240 也会把载荷钳住，
 * 单帧只从 224B 变成 240B，吞吐几乎不变，却要额外承担超出验证配置的风险，
 * 因此不取更大值。
 */
export const DEFAULT_MTU = 247
const START_ACK_TIMEOUT_MS = 10000
const DATA_ACK_TIMEOUT_MS = 5000
/**
 * END ACK 超时放宽到 30s。
 *
 * 接收端在处理 END 时会先落盘 + 回读校验整份文件（`img_store_finalize` →
 * `img_store_head_get` → `img_store_verify`），随后**立即进入整屏解码刷新**
 * （`jpeg_decode_show`）。虽然固件把 ACK 发在解码之前，但主循环此时被解码/刷屏
 * 长时间占住，notify 可能要到解码结束才真正发出，10s 容易不够。
 */
const END_ACK_TIMEOUT_MS = 30000
const FORMAT_ACK_TIMEOUT_MS = 5000
const MAX_START_RETRANS = 3
const MAX_DATA_RETRANS = 5
const MAX_END_RETRANS = 5

/** 可自动重试的状态（收到这些 NACK 时按重试策略处理） */
function isRetryableStatus(status: number): boolean {
  return status === ST_CRC || status === ST_SEQ ||
    status === ST_OFFSET || status === ST_TIMEOUT
}

// ── 链路参数推导（引擎与页面共用，避免显示值与实际值不一致）──

/** 由「单次 BLE 写入上限」推导出的分片计划 */
export interface JpguLinkPlan {
  /** 协商/读取到的 MTU */
  mtu: number
  /** 单次 BLE 写入上限 = MTU - 3（ATT 负载） */
  attPayload: number
  /** JPGU DATA 单帧载荷（受接收端缓冲上限约束，≤ MAX_CHUNK_SIZE） */
  chunkSize: number
  /** 单帧总字节 = 18(头) + chunkSize + 2(CRC16) */
  frameSize: number
  /** 发完一帧需要几次 BLE 写入 */
  writesPerFrame: number
}

/**
 * 由 ATT 负载计算本次传输的分片参数。
 * @param attPayload 单次 BLE 写入上限字节数（通常为 MTU - 3）
 */
export function planLink(attPayload: number): JpguLinkPlan {
  const payload = Math.max(MIN_WRITE_SIZE, Math.floor(attPayload))
  const chunkSize = Math.min(
    MAX_CHUNK_SIZE,
    Math.max(MIN_CHUNK_SIZE, payload - DATA_FIXED_OVERHEAD),
  )
  const frameSize = DATA_FIXED_OVERHEAD + chunkSize
  return {
    mtu: payload + 3,
    attPayload: payload,
    chunkSize,
    frameSize,
    writesPerFrame: Math.max(1, Math.ceil(frameSize / payload)),
  }
}

// ── 类型 ──

export interface JpguTransferProgress {
  currentSeq: number
  totalPackets: number
  acked: number
  retransmissions: number
  phase: 'init' | 'ready' | 'transferring' | 'ending' | 'done'
  /**
   * 已确认 DATA 帧的平均往返耗时（ms）。
   * 微信没有「连接间隔」API，停等模型下每帧往返耗时是连接间隔的实测下界，
   * 取多次样本的最小值即可近似连接间隔。
   */
  avgFrameMs: number
  /** 已确认 DATA 帧的最小往返耗时（ms） */
  minFrameMs: number
}

interface AckFrame {
  cmd: number // CMD_ACK | CMD_NACK
  fileId: number
  seq: number
  status: number
}

interface AckExpect {
  fileId: number // -1 表示接受任意 file_id
  seq: number
}

// ── CRC 工具 ──

/** CRC16-CCITT-FALSE: 多项式 0x1021, 初始值 0xFFFF */
export function crc16CcittFalse(
  data: ArrayBuffer | Uint8Array,
  offset = 0,
  byteLength?: number,
): number {
  /**
   * ★ 不能用 `new Uint8Array(data, offset, byteLength)` 做范围切片：
   *   当 data 是 TypedArray 时，构造器匹配的是「类数组」重载，
   *   offset / byteLength 会被**静默忽略**，导致整段入算。
   *   withCrc16() 传入的缓冲末尾正好有 2 字节 CRC 占位（0x00 0x00），
   *   多算这 2 字节会让接收端 ir_crc16(pkt, len-2) 比对失败 → NACK CRC(1)。
   *   注意：协议文档的自检向量 "123456789"→0x29B1 因为 offset=0 且
   *   byteLength 等于全长，用错误写法也照样通过，掩盖了该缺陷。
   */
  const src = data instanceof Uint8Array ? data : new Uint8Array(data)
  const start = offset
  const end = byteLength === undefined ? src.length : start + byteLength

  let crc = 0xFFFF
  for (let i = start; i < end; i++) {
    crc ^= src[i] << 8
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF
    }
  }
  return crc
}

/** CRC32 (zlib, 反射多项式 0xEDB88320): 查表实现 */
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  return t
})()

export function crc32(data: ArrayBuffer | Uint8Array): number {
  const bytes = new Uint8Array(data)
  let crc = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8)
  }
  return (crc ^ 0xFFFFFFFF) >>> 0
}

// ── 帧构建（小端）──

function le16(v: number): [number, number] {
  return [v & 0xFF, (v >> 8) & 0xFF]
}

function le32(v: number): [number, number, number, number] {
  return [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF]
}

function withCrc16(head: number[], tail: Uint8Array): Uint8Array {
  const total = head.length + tail.byteLength + 2
  const buf = new Uint8Array(total)
  buf.set(head, 0)
  buf.set(tail, head.length)
  const crc = crc16CcittFalse(buf, 0, head.length + tail.byteLength)
  const [lo, hi] = le16(crc)
  buf[head.length + tail.byteLength] = lo
  buf[head.length + tail.byteLength + 1] = hi
  return buf
}

/** START 帧: MAGIC VERSION CMD fid file_size file_crc32 chunk_size name_len filename crc16 */
function buildStart(
  fileId: number,
  fileSize: number,
  fileCrc32: number,
  chunkSize: number,
  name: Uint8Array,
): Uint8Array {
  const head = [
    ...MAGIC, VERSION, CMD_START,
    ...le16(fileId),
    ...le32(fileSize),
    ...le32(fileCrc32),
    ...le16(chunkSize),
    name.byteLength,
  ]
  return withCrc16(head, name)
}

/** DATA 帧: MAGIC VERSION CMD fid seq offset payload_len payload crc16 */
function buildData(fileId: number, seq: number, offset: number, payload: Uint8Array): Uint8Array {
  const head = [
    ...MAGIC, VERSION, CMD_DATA,
    ...le16(fileId),
    ...le32(seq),
    ...le32(offset),
    ...le16(payload.byteLength),
  ]
  return withCrc16(head, payload)
}

/** END 帧: MAGIC VERSION CMD fid total_chunks file_crc32 crc16 */
function buildEnd(fileId: number, totalChunks: number, fileCrc32: number): Uint8Array {
  const head = [
    ...MAGIC, VERSION, CMD_END,
    ...le16(fileId),
    ...le32(totalChunks),
    ...le32(fileCrc32),
  ]
  return withCrc16(head, new Uint8Array(0))
}

/** FORMAT 帧: MAGIC VERSION CMD fid crc16 */
function buildFormat(fileId: number): Uint8Array {
  const head = [
    ...MAGIC, VERSION, CMD_FORMAT,
    ...le16(fileId),
  ]
  return withCrc16(head, new Uint8Array(0))
}

/** 解析 13B ACK/NACK；非法帧返回 null */
function parseAck(bytes: Uint8Array): AckFrame | null {
  if (bytes.byteLength < 13) return null
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== MAGIC[i]) return null
  }
  if (bytes[4] !== VERSION) return null
  const cmd = bytes[5]
  if (cmd !== CMD_ACK && cmd !== CMD_NACK) return null
  return {
    cmd,
    fileId: bytes[6] | (bytes[7] << 8),
    seq: (bytes[8] | (bytes[9] << 8) | (bytes[10] << 16) | (bytes[11] << 24)) >>> 0,
    status: bytes[12],
  }
}

/** 文件名转 ASCII（≤48B，超长截断，非 ASCII 折叠为 '_'） */
function toAsciiName(raw: string): Uint8Array {
  const bytes: number[] = []
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x20 && code <= 0x7E) bytes.push(code)
    else bytes.push(0x5F) // '_'
    if (bytes.length >= 48) break
  }
  if (bytes.length === 0) {
    for (const ch of 'file') bytes.push(ch.charCodeAt(0))
  }
  return new Uint8Array(bytes)
}

// ── 引擎 ──

export class JpguFileTransfer {
  private connector: BleConnector
  private cancelled = false

  // 回调
  onProgress: ((p: JpguTransferProgress) => void) | null = null
  onLog: ((msg: string, type: 'info' | 'send' | 'recv' | 'error' | 'warn') => void) | null = null
  onComplete: ((success: boolean, reason?: string) => void) | null = null

  // 通知等待状态
  private notifyHandler: ((charId: string, data: ArrayBuffer, svcId: string) => void) | null = null
  private ackResolver: ((ack: AckFrame) => void) | null = null
  private ackExpect: AckExpect | null = null
  private cancelReject: (() => void) | null = null

  // 参数（format/transfer 共用，按调用方传入）
  private writeSize = 20

  constructor(connector: BleConnector) {
    this.connector = connector
  }

  cancel(): void {
    this.cancelled = true
    if (this.cancelReject) {
      this.cancelReject()
      this.cancelReject = null
    }
    this.log('操作已取消', 'warn')
  }

  /** 发送 FORMAT 清空接收端存储，等待 FORMAT ACK */
  async format(): Promise<boolean> {
    this.cancelled = false
    try {
      return await this.runFormat()
    } catch (e: any) {
      this.log(`FORMAT 失败: ${e.message}`, 'error')
      return false
    } finally {
      this.cleanup()
    }
  }

  private async runFormat(): Promise<boolean> {
    if (!this.connector.isConnected()) throw new Error('设备尚未连接')
    this.log('准备发送 FORMAT...', 'info')

    await this.prepareChannel()
    const fileId = (Date.now() & 0xFFFF) >>> 0

    const frame = buildFormat(fileId)
    this.log(`发送 FORMAT: file_id=${fileId}, ${frame.byteLength}B`, 'send')
    await this.sendFrame(frame)

    this.log('等待 FORMAT ACK...', 'info')
    const ack = await this.waitAck({ fileId: -1, seq: 0 }, FORMAT_ACK_TIMEOUT_MS, '等待 FORMAT ACK 超时')
    if (ack.cmd !== CMD_ACK) {
      throw new Error(`FORMAT 被拒: ${STATUS_TEXT[ack.status] ?? ack.status}`)
    }
    this.log('FORMAT 完成', 'recv')
    return true
  }

  /** 主流程: 按 JPGU START → DATA×N → END 传输整个文件 */
  async transfer(fileData: ArrayBuffer, fileName = ''): Promise<boolean> {
    this.cancelled = false
    try {
      const ok = await this.runTransfer(fileData, fileName)
      return ok
    } catch (e: any) {
      this.log(`传输失败: ${e.message}`, 'error')
      this.onComplete?.(false, e.message)
      return false
    } finally {
      this.cleanup()
    }
  }

  private async runTransfer(fileData: ArrayBuffer, fileName: string): Promise<boolean> {
    const progress: JpguTransferProgress = {
      currentSeq: 0, totalPackets: 0, acked: 0,
      retransmissions: 0, phase: 'init',
      avgFrameMs: 0, minFrameMs: 0,
    }

    // 入参自检：必须是真的 ArrayBuffer 且非空。
    // 若调用方误把二进制经 setData 往返（ArrayBuffer 会退化成普通对象），
    // byteLength 会是 undefined —— 那样 START 帧的 file_size 会写成 0，
    // 接收端校验 file_size==0 直接回 NACK PARAM(6)，表现为「START 被拒」。
    if (typeof fileData?.byteLength !== 'number') {
      throw new Error('文件数据不是有效的 ArrayBuffer（可能被 setData 序列化破坏）')
    }
    if (fileData.byteLength === 0) throw new Error('文件为空，无法传输')
    if (!this.connector.isConnected()) throw new Error('设备尚未连接')

    // ── Step 1: MTU（平台分工）──
    //   Android — 小程序主动请求（wx.setBLEMTU），目标 DEFAULT_MTU=247 → ATT payload 244
    //   iOS     — 小程序**不能**主动设 MTU。MTU 由 TS8001 固件端发起协商，
    //             小程序只读取协商结果并按它切片（BleConnector.ensureMtu 在非 Android
    //             分支只调 getBLEMTU，不会触碰 setBLEMTU）。
    //             读不到时按 20B 保守写入：帧被拆成多次写，协议依旧成立，只是吞吐下降。
    // 因此 DEFAULT_MTU 只影响 Android，改它不会改变 iOS 的行为。
    if (this.cancelled) return false
    progress.phase = 'init'
    this.setProgress(progress)

    const android = isAndroidPlatform()
    this.log(android ? `[Android] 主动请求 MTU=${DEFAULT_MTU}` : '[iOS] 不设 MTU，读取固件协商结果', 'info')

    let attPayload = MIN_WRITE_SIZE
    try {
      attPayload = await this.connector.setMtu(DEFAULT_MTU)
    } catch {
      this.log('MTU 读取失败，按 20B 保守写入', 'warn')
      attPayload = MIN_WRITE_SIZE
    }
    try { await this.connector.requestHighConnectionPriority() } catch (_e) { /* 非关键 */ }

    // 分片参数由 planLink 统一推导（页面显示用同一个函数，避免两处不一致）
    const plan = planLink(attPayload)
    this.writeSize = plan.attPayload
    const chunkSize = plan.chunkSize
    // ★ chunkSize 一旦写入 START 就不可再变（它决定 offset 步长），
    //   运行时只能调整 writeSize（BLE 写入切片），两者互不影响。
    this.log(
      `链路 MTU=${plan.mtu}, 单次写入=${plan.attPayload}B, ` +
      `单帧载荷=${chunkSize}B, 帧长=${plan.frameSize}B (${plan.writesPerFrame} 次写入)`,
      'info',
    )

    const fileBytes = new Uint8Array(fileData)
    const fileSize = fileBytes.byteLength
    const fileCrc = crc32(fileData)
    const totalChunks = Math.ceil(fileSize / chunkSize)
    progress.totalPackets = totalChunks
    const fileId = (Date.now() & 0xFFFF) >>> 0

    this.log(
      `文件: ${fileSize}B, CRC32=0x${fileCrc.toString(16).toUpperCase()}, ${totalChunks} 帧`,
      'info',
    )

    // ── Step 2: 服务发现 + 订阅 Notify ──
    if (this.cancelled) return false
    progress.phase = 'ready'
    this.setProgress(progress)
    await this.prepareChannel()

    // ── Step 3: START ──
    if (this.cancelled) return false
    const name = toAsciiName(fileName)
    this.log(`发送 START: id=${fileId} size=${fileSize} crc32=0x${fileCrc.toString(16).toUpperCase()} chunk=${chunkSize} name="${String.fromCharCode(...name)}"`, 'send')
    await this.sendWithRetry(
      () => buildStart(fileId, fileSize, fileCrc, chunkSize, name),
      { fileId, seq: 0 },
      START_ACK_TIMEOUT_MS,
      MAX_START_RETRANS,
      'START',
    )
    this.log('START ACK 收到，开始传输', 'recv')

    // ── Step 4: 逐帧 DATA ──
    progress.phase = 'transferring'
    this.setProgress(progress)

    let totalFrameMs = 0
    for (let seq = 0; seq < totalChunks; seq++) {
      if (this.cancelled) return false
      progress.currentSeq = seq
      this.setProgress(progress)

      const offset = seq * chunkSize
      const chunk = fileBytes.slice(offset, Math.min(offset + chunkSize, fileSize))

      // 停等模型下「一次写 + 一次 ACK」的往返耗时，用于实测连接间隔
      const tFrame = Date.now()
      await this.sendWithRetry(
        () => buildData(fileId, seq, offset, chunk),
        { fileId, seq },
        DATA_ACK_TIMEOUT_MS,
        MAX_DATA_RETRANS,
        `DATA ${seq}/${totalChunks}`,
      )
      const frameMs = Date.now() - tFrame
      totalFrameMs += frameMs
      progress.avgFrameMs = Math.round(totalFrameMs / (seq + 1))
      if (progress.minFrameMs === 0 || frameMs < progress.minFrameMs) {
        progress.minFrameMs = frameMs
      }

      progress.acked++
      if (seq === 0 || (seq + 1) % 20 === 0 || seq === totalChunks - 1) {
        this.log(`帧 ${seq + 1}/${totalChunks} 已确认`, 'recv')
      }
      this.setProgress(progress)
    }
    if (this.cancelled) return false

    // 吞吐诊断（仅日志）：停等模型下每帧往返 ≈ 一次写 + 一次 ACK。
    // 微信没有连接间隔 API，故不把它当「连接间隔」展示。
    if (progress.acked > 0) {
      this.log(
        `每帧往返 平均 ${progress.avgFrameMs}ms / 最快 ${progress.minFrameMs}ms（共 ${progress.acked} 帧）`,
        'info',
      )
    }

    // ── Step 5: END ──
    progress.phase = 'ending'
    this.setProgress(progress)
    this.log('发送 END...', 'info')
    await this.sendWithRetry(
      () => buildEnd(fileId, totalChunks, fileCrc),
      { fileId, seq: totalChunks },
      END_ACK_TIMEOUT_MS,
      MAX_END_RETRANS,
      'END',
      { paramOnRetryMeansDone: true },
    )
    this.log('END ACK 收到，整文件校验通过', 'recv')

    progress.phase = 'done'
    this.setProgress(progress)
    this.onComplete?.(true)
    return true
  }

  // ── 通道准备/清理 ──

  /** MTU 后置的公共准备：发现服务 → 注册通知处理器 → 订阅 Notify */
  private async prepareChannel(): Promise<void> {
    try {
      await this.connector.discoverAllServices()
    } catch (e: any) {
      throw new Error(`服务发现失败: ${e.message}`)
    }
    this.installNotifyHandler()
    try {
      await this.connector.subscribeNotify(SERVICE_UUID, NOTIFY_UUID)
      this.log('已订阅 0xFE62', 'info')
    } catch (e: any) {
      throw new Error(`订阅 Notify 失败: ${e.message}`)
    }
  }

  private cleanup(): void {
    if (this.notifyHandler && this.connector.isConnected()) {
      this.connector.offNotify(this.notifyHandler)
      this.notifyHandler = null
    }
    this.ackResolver = null
    this.ackExpect = null
    this.cancelReject = null
    if (this.connector.isConnected()) {
      this.connector.unsubscribeNotify(SERVICE_UUID, NOTIFY_UUID).catch(() => {})
    }
  }

  // ── 通知分发 ──

  private installNotifyHandler(): void {
    const handler = (_charId: string, data: ArrayBuffer, _svcId: string) => {
      if (this.cancelled) return
      const bytes = new Uint8Array(data)
      const ack = parseAck(bytes)
      if (!ack) {
        this.log(`忽略非 ACK 通知(${bytes.byteLength}B)`, 'warn')
        return
      }
      const expect = this.ackExpect
      if (!expect || !this.ackResolver) {
        this.log(`忽略无等待的 ACK: cmd=0x${ack.cmd.toString(16)} seq=${ack.seq} status=${ack.status}`, 'warn')
        return
      }
      // file_id 匹配：期望 -1 表示接受任意；同时放行对方回 0 的 CRC NACK
      if (!(expect.fileId === -1 || ack.fileId === expect.fileId || ack.fileId === 0)) return
      if (ack.seq !== expect.seq) {
        this.log(`忽略迟到的 ACK/NAK: seq=${ack.seq}，期望 ${expect.seq}`, 'warn')
        return
      }
      const resolve = this.ackResolver
      this.ackResolver = null
      this.ackExpect = null
      resolve(ack)
    }
    this.notifyHandler = handler
    this.connector.onNotify(handler)
  }

  // ── 发送与等待 ──

  /** 把一个完整帧切成 ≤ writeSize 的 BLE 写依次下发（字节流模型） */
  private async sendFrame(frame: Uint8Array): Promise<void> {
    let offset = 0
    while (offset < frame.byteLength) {
      if (this.cancelled) return
      const n = Math.min(this.writeSize, frame.byteLength - offset)
      const part = new Uint8Array(n)
      part.set(frame.subarray(offset, offset + n))
      await this.connector.write(SERVICE_UUID, WRITE_UUID, part.buffer, 'writeNoResponse')
      offset += n
    }
  }

  /** 发送一帧并等待 ACK；发送失败/超时/可重试 NAK 按帧重发，超限或致命 NAK 抛错 */
  private async sendWithRetry(
    build: () => Uint8Array,
    expect: AckExpect,
    timeoutMs: number,
    maxRetrans: number,
    tag: string,
    opts?: {
      /**
       * 重发阶段收到 PARAM(6) 时视为「已由上一帧完成」。
       *
       * 仅用于 END：接收端只有在整份文件落盘且 CRC32 回读校验通过后才会把状态
       * 置回 WAIT_START；此后重发的 END 会因 `s_state != RECV_DATA` 被回 PARAM(6)。
       * 也就是「重发 END 拿到 PARAM(6)」等价于「首次 END 已被接受」。
       * 首次发送（attempt==1）拿到 PARAM(6) 仍按失败处理。
       */
      paramOnRetryMeansDone?: boolean
    },
  ): Promise<void> {
    let attempt = 0
    for (;;) {
      if (this.cancelled) throw new Error('已取消')
      attempt++
      const frame = build()

      // 1. 发送整帧（内部按 writeSize 切片），失败按帧重发
      try {
        await this.sendFrame(frame)
      } catch (e: any) {
        if (attempt >= maxRetrans) {
          throw new Error(`${tag} 发送失败(重试 ${attempt} 次): ${e.message}`)
        }
        this.log(`${tag} 发送失败，重发 (${attempt}/${maxRetrans})`, 'warn')
        continue
      }

      // 2. 等待本帧 ACK/NACK
      let ack: AckFrame
      try {
        ack = await this.waitAck(expect, timeoutMs, `等待 ${tag} ACK 超时`)
      } catch (e: any) {
        if (e.message === '已取消') throw e
        if (attempt >= maxRetrans) {
          throw new Error(`${tag} 超时(重试 ${attempt} 次)`)
        }
        this.log(`${tag} 超时，重发 (${attempt}/${maxRetrans})`, 'warn')
        continue
      }

      // 3. 结果判定
      if (ack.cmd === CMD_ACK) return
      const status = ack.status

      // 3a. END 重发时收到 PARAM(6)：接收端已复位 → 首次 END 已被接受
      if (opts?.paramOnRetryMeansDone && status === ST_PARAM && attempt > 1) {
        this.log(
          `${tag} 重发收到 PARAM(6)：接收端已退出接收态，判定首次 ${tag} 已被接受（设备已完成落盘与 CRC32 校验）`,
          'warn',
        )
        return
      }

      if (isRetryableStatus(status)) {
        if (attempt >= maxRetrans) {
          throw new Error(`${tag} NAK(${STATUS_TEXT[status] ?? status}) 重试超限`)
        }
        // CRC(1) 表示接收端解出的帧内容与帧尾 CRC16 不符，常见成因是链路把一次
        // BLE 写入截断/丢弃（例如 iOS 实际可写长度小于小程序假设值）。此时把单次
        // 写入长度减半再试：只改变帧被切成几次写，**不改变帧边界与 offset 步长**，
        // 所以协议与已声明的 chunk_size 依旧自洽。
        if (status === ST_CRC) this.shrinkWriteSize()
        this.log(`${tag} NAK: ${STATUS_TEXT[status] ?? status}(${status})，重发 (${attempt}/${maxRetrans})`, 'warn')
        continue
      }
      throw new Error(`${tag} 被拒: ${STATUS_TEXT[status] ?? status}(${status})`)
    }
  }

  private waitAck(expect: AckExpect, ms: number, errMsg: string): Promise<AckFrame> {
    this.ackExpect = expect
    return new Promise<AckFrame>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const onAck = (ack: AckFrame) => {
        if (timer) { clearTimeout(timer); timer = null }
        resolve(ack)
      }
      this.ackResolver = onAck
      const fail = (err: Error) => {
        if (timer) { clearTimeout(timer); timer = null }
        if (this.ackResolver === onAck) {
          this.ackResolver = null
          this.ackExpect = null
          this.cancelReject = null
        }
        reject(err)
      }
      this.cancelReject = () => fail(new Error('已取消'))
      timer = setTimeout(() => fail(new Error(errMsg)), ms)
    })
  }

  // ── 工具 ──

  /**
   * 链路 CRC 失败时把单次 BLE 写入长度减半（下限 20B）。
   *
   * 只影响「一帧被切成几次写」，不改帧边界，因此不违反已声明的 chunk_size；
   * 目的是适配「小程序假设的可写长度大于平台实际值」这一类情况
   * （iOS 上 CoreBluetooth 会按自己的上限截断，不一定报错）。
   */
  private shrinkWriteSize(): void {
    const next = Math.max(MIN_WRITE_SIZE, Math.floor(this.writeSize / 2))
    if (next < this.writeSize) {
      this.log(`链路 CRC 失败，单次写入 ${this.writeSize}B → ${next}B`, 'warn')
      this.writeSize = next
    }
  }

  private setProgress(p: JpguTransferProgress): void {
    this.onProgress?.({ ...p })
  }

  private log(msg: string, type: 'info' | 'send' | 'recv' | 'error' | 'warn' = 'info'): void {
    this.onLog?.(msg, type)
  }
}
